import type { Db } from "./db";
import { getProject, latestPositions, listDevices, listStops, loadRoute, projectClock, type Stop } from "./repo";
import { liveLeg, plannedLegs, remainingOnLeg, routerFor, type Leg } from "./crew";
import { ROLE_PERMISSIONS, can, type Role } from "@/lib/core/permissions";
import { assessCrew, calibrate, makeEtaFn, type Eta } from "@/lib/core/eta";
import { alternativeAfter, isUsable, longGaps, nextStop, stopM } from "@/lib/core/stops";
import { liveStatus, movingTimeS } from "@/lib/core/tracking";
import { haversineM } from "@/lib/core/geo";
import { buildPackage, rangeCheck, sectionNeed, type SectionTargets } from "@/lib/core/fuel";
import { deliveryState, MESSAGE_TEMPLATES, type MessageCode } from "@/lib/core/messages";
import type { ProgressState } from "@/lib/core/progress";
import type { DeviceView, LegView, Snapshot, StopView, Warning, HandoverView } from "@/lib/core/snapshot";
import { formatClock, formatDuration, km } from "@/lib/core/time";

const legView = (l: Leg): LegView => ({
  fromStopId: l.fromStopId,
  toStopId: l.toStopId,
  ok: l.ok,
  error: l.error,
  provider: l.provider,
  coordinates: l.coordinates,
  distanceM: l.distanceM,
  durationS: l.durationS,
  trafficAware: l.trafficAware,
  isDemo: l.isDemo,
  computedAt: l.computedAt,
});

export async function buildSnapshot(db: Db, projectId: string, me: { id: string; displayName: string }, role: Role, opts: { computeRoutes?: boolean } = {}): Promise<Snapshot> {
  const project = (await getProject(db, projectId))!;
  const clock = await projectClock(db, project);
  const now = clock.now;
  const S = project.settings;
  const sensitive = can(role, "sensitive.read");
  const route = await loadRoute(db, project.activeRouteVersionId);
  const stops = await listStops(db, projectId);
  const devices = await listDevices(db, projectId);
  const positions = await latestPositions(db, projectId);
  const warnings: Warning[] = [];
  const assumptions: string[] = [];

  // ---------- Geräte ----------
  const deviceViews: DeviceView[] = [];
  for (const d of devices.filter((x) => !x.revokedAt)) {
    const p = positions.find((x) => x.deviceId === d.id) ?? null;
    const trailRows = await db.query<{ lat: number; lon: number }>(
      `select lat, lon from location_updates where device_id=$1 and accepted and device_time > $2 and device_time <= $3 order by device_time asc`,
      [d.id, new Date(now - 30 * 60 * 1000), new Date(now + 60000)],
    );
    deviceViews.push({
      id: d.id,
      role: d.role,
      label: d.label,
      personName: d.personName,
      source: d.source,
      trackingEnabled: d.trackingEnabled,
      revoked: !!d.revokedAt,
      position: p && p.deviceTime <= now + 120000 ? p : null,
      trail: trailRows.filter((_, i) => i % 2 === 0 || i === trailRows.length - 1).map((r) => [r.lon, r.lat]),
    });
  }
  // Mehrere Geräte pro Rolle möglich (z. B. OwnTracks + App): pro Rolle zuerst das aktive Gerät mit der
  // neusten Position. Die Liste wird so sortiert, damit auch alle Ansichten (find nach Rolle) dieses nehmen.
  deviceViews.sort(
    (a, b) =>
      a.role.localeCompare(b.role) ||
      Number(b.trackingEnabled) - Number(a.trackingEnabled) ||
      (b.position?.deviceTime ?? 0) - (a.position?.deviceTime ?? 0),
  );
  const riderDev = deviceViews.find((d) => d.role === "rider") ?? null;
  const carDev = deviceViews.find((d) => d.role === "vehicle") ?? null;
  const riderStatus = liveStatus(riderDev?.position?.deviceTime, now, S.thresholds, riderDev?.trackingEnabled ?? false);
  const carStatus = liveStatus(carDev?.position?.deviceTime, now, S.thresholds, carDev?.trackingEnabled ?? false);
  if (riderStatus === "OFFLINE")
    warnings.push({ level: "critical", key: "rider-offline", text: "Fahrer-GPS OFFLINE – letzte Position ist veraltet. Funk/Telefon nutzen, vereinbarten Fallback prüfen." });
  else if (riderStatus === "VERZÖGERT") warnings.push({ level: "warn", key: "rider-delayed", text: "Fahrer-GPS verzögert." });
  else if (riderStatus === "UNBEKANNT") warnings.push({ level: "info", key: "rider-unknown", text: "Kein Fahrer-Standort vorhanden oder Tracking gestoppt." });
  if (carStatus === "OFFLINE") warnings.push({ level: "warn", key: "car-offline", text: "Auto-GPS OFFLINE – Autoposition veraltet, Offline-Roadbook & Navi-Links nutzen." });

  // ---------- Fortschritt ----------
  let progress: (ProgressState & { remainingM: number }) | null = null;
  if (route) {
    const pr = await db.one<{ state: ProgressState; route_version_id: string }>(`select state, route_version_id from rider_progress where project_id=$1`, [projectId]);
    if (pr && pr.route_version_id === route.id) progress = { ...pr.state, remainingM: Math.max(0, route.stats.totalM - pr.state.m) };
    if (progress && ["abseits", "unplausibel", "ungenau"].includes(progress.state))
      warnings.push({ level: "warn", key: "progress", text: `Streckenfortschritt unsicher (${progress.state}); km eingefroren bei ${km(progress.m)}.` });
    if (progress?.state === "resync")
      warnings.push({ level: "warn", key: "resync", text: `Fahrer mehrfach bei ${km(progress.suggestedM ?? 0)} gesehen – Fortschritt manuell bestätigen.` });
  } else warnings.push({ level: "warn", key: "no-route", text: "Keine Fahrer-GPX aktiv. Bitte im Roadbook importieren." });
  const riderM = progress?.m ?? 0;

  // ---------- Rennzeit ----------
  const startRow = await db.one<{ at: Date }>(
    `select min(device_time) as at from location_updates where project_id=$1 and role='rider' and accepted and route_m > 50`,
    [projectId],
  );
  const startedAt = project.settings && startRow?.at ? startRow.at.getTime() : null;
  let movingS: number | null = null;
  let elapsedS: number | null = null;
  if (startedAt) {
    const fixes = await db.query<{ lat: number; lon: number; device_time: Date }>(
      `select lat, lon, device_time from location_updates where project_id=$1 and role='rider' and accepted and device_time >= $2 and device_time <= $3 order by device_time`,
      [projectId, new Date(startedAt), new Date(now)],
    );
    movingS = movingTimeS(fixes.map((f) => ({ lat: f.lat, lon: f.lon, deviceTime: f.device_time.getTime() })));
    elapsedS = (now - startedAt) / 1000;
  }

  // ---------- ETA ----------
  let paceRatio = 1;
  let paceCovered = 0;
  let etaFn: ((m: number) => Eta | null) | null = null;
  const activeStops = stops.filter((s) => s.active && s.status !== "skipped");
  if (route) {
    const samples = await db.query<{ route_m: number; device_time: Date }>(
      `select route_m, device_time from location_updates where project_id=$1 and role='rider' and accepted and match_state in ('ok','manuell') and route_m is not null
         and device_time > $2 and device_time <= $3 order by device_time`,
      [projectId, new Date(now - 90 * 60 * 1000), new Date(now)],
    );
    const cal = calibrate(route.index, samples.map((s) => ({ m: s.route_m, at: s.device_time.getTime() })), S.rider);
    paceRatio = cal.ratio;
    paceCovered = cal.coveredM;
    const atStop = stops.find((s) => s.riderArrivedAt && !s.riderDepartedAt && s.status !== "skipped");
    const remainingStopS = atStop ? Math.max(0, (atStop.riderArrivedAt! + atStop.maxStopMin * 60000 - now) / 1000) : 0;
    let extra = 0;
    if (riderStatus === "VERZÖGERT") extra += 5;
    if (riderStatus === "OFFLINE") extra += 15;
    if (progress && progress.state !== "ok" && progress.state !== "manuell") extra += 8;
    const fromAt = progress ? Math.min(progress.at, now) : now;
    etaFn = makeEtaFn(
      {
        route: route.index,
        fromM: riderM,
        fromAt: riderStatus === "LIVE" ? now : fromAt,
        now,
        rideElapsedS: movingS ?? 0,
        ratio: paceRatio,
        params: S.rider,
        pauses: activeStops.filter(isUsable).map((s) => ({ m: stopM(s), durationS: s.maxStopMin * 60 })),
        extraUncertaintyPct: extra,
        remainingStopS,
      },
      route.stats.totalM,
    );
    assumptions.push(
      `Modell: flach ${S.rider.flatSpeedKmh} km/h, Anstieg VAM ${S.rider.vamMPerH} m/h, Abfahrt max. ${S.rider.descentMaxKmh} km/h, Ermüdung +${S.rider.fatiguePctPerHour} %/h.`,
      `Kalibrierung aus letzten Bewegungsabschnitten: Faktor ${paceRatio.toFixed(2)} (${km(paceCovered)} ausgewertet).`,
      `Pausen: geplante max. Stopdauer je aktivem Stopp; Unsicherheit ±(${S.rider.uncertaintyBasePct} % + ${S.rider.uncertaintyPerHourPct} % · √h)${extra ? ` + ${extra} % (GPS/Zuordnung)` : ""}.`,
    );
    if (riderStatus !== "LIVE") assumptions.push("ETA ab letzter bestätigter Position gerechnet – Fahrer könnte inzwischen weiter sein. UNSICHER.");
  }

  // ---------- Stopps ----------
  const borderKm = S.borderKm;
  const stopViews: StopView[] = stops.map((s) => {
    const m = stopM(s);
    const eta = etaFn && s.status !== "skipped" && m >= riderM - 50 ? etaFn(m) : null;
    const passed = m < riderM - 150 || !!s.riderDepartedAt;
    const est = route && !s.rider ? route.index.pointAt(s.plannedKm * 1000) : null;
    return {
      id: s.id,
      code: s.code,
      name: s.name,
      kind: s.kind,
      status: s.status,
      active: s.active,
      usable: isUsable(s),
      sortOrder: s.sortOrder,
      plannedKm: s.plannedKm,
      m,
      mSource: s.routeM != null ? "pin" : "plan",
      routeOffsetM: s.routeOffsetM,
      rider: s.rider,
      riderPrecision: s.riderPrecision,
      parking: s.parking,
      parkingPrecision: s.parkingPrecision,
      estimatedPoint: est ? { lat: est.lat, lon: est.lon } : null,
      isDemoPin: s.isDemoPin,
      footpathNote: sensitive ? s.footpathNote : null,
      accessNotes: sensitive ? s.accessNotes : null,
      parkingRights: sensitive ? s.parkingRights : null,
      passNotes: sensitive ? s.passNotes : null,
      closures: sensitive ? s.closures : null,
      maxStopMin: s.maxStopMin,
      materials: sensitive ? s.materials : [],
      tasks: sensitive ? s.tasks : [],
      fallbackStopId: s.fallbackStopId,
      plannedRiderEta: s.plannedRiderEta,
      plannedCrewEta: s.plannedCrewEta,
      riderEtaOverride: s.riderEtaOverride,
      riderEta: s.riderEtaOverride ? { mid: s.riderEtaOverride, low: s.riderEtaOverride, high: s.riderEtaOverride, movingS: 0, pauseS: 0, uncertaintyPct: 0 } : eta,
      riderEtaManual: !!s.riderEtaOverride,
      crewArrivedAt: s.crewArrivedAt,
      riderArrivedAt: s.riderArrivedAt,
      riderDepartedAt: s.riderDepartedAt,
      passed,
      version: s.version,
      country: borderKm != null && m >= borderKm * 1000 ? "FR" : "CH",
    };
  });

  // ---------- Nächster Stopp & Crew ----------
  const next = nextStop(stops.filter((s) => !s.riderDepartedAt && s.status !== "done"), riderM);
  const computeRoutes = opts.computeRoutes !== false;
  const legs = route ? await plannedLegs(db, project, route, stops, computeRoutes) : [];
  const router = routerFor(project, route);
  let nextView: Snapshot["next"] = null;
  let routingOk = true;
  let routingError: string | null = null;
  if (next) {
    const nv = stopViews.find((v) => v.id === next.id)!;
    const carPos = carDev?.position ?? null;
    const carFresh = carStatus === "LIVE" || carStatus === "VERZÖGERT";
    const leg = await liveLeg(db, project, route, carPos && carFresh ? carPos : null, next, now, computeRoutes);
    const arrivedAt =
      next.crewArrivedAt ?? (carPos && next.parking && carFresh && haversineM(carPos, next.parking) < 150 ? carPos.deviceTime : null);
    const rem = leg && carPos ? remainingOnLeg(leg, carPos) : null;
    if (leg && !leg.ok) {
      routingOk = false;
      routingError = leg.error;
    }
    const legUsable = leg && leg.ok && carFresh && (!rem || rem.offLegM < 1500);
    const carDurationS = arrivedAt ? 0 : legUsable && leg!.durationS != null && rem && leg!.distanceM ? leg!.durationS * (rem.remainingM / Math.max(1, leg!.distanceM)) : legUsable ? leg!.durationS : null;
    const assessment = assessCrew({
      now,
      riderEta: nv.riderEta,
      carDurationS,
      carArrivedAt: arrivedAt,
      prepS: S.prepMin * 60,
      okBufferS: S.okBufferMin * 60,
    });
    if (!carFresh && !arrivedAt) warnings.push({ level: "warn", key: "car-eta", text: "Auto-ETA unbekannt: kein aktueller Autostandort." });
    if (leg && !leg.ok) warnings.push({ level: "warn", key: "routing", text: `Routing ausgefallen: ${leg.error} Externen Navigationslink verwenden – keine Fahrzeit verfügbar.` });
    if (!leg && carFresh && !arrivedAt) warnings.push({ level: "warn", key: "routing-none", text: "Keine Autostrecke berechnet – externen Navigationslink verwenden." });
    if (leg?.ok && !leg.trafficAware) assumptions.push(`Auto-ETA vom Routingdienst „${leg.provider}“${leg.isDemo ? " (DEMO, synthetisch)" : ""} – OHNE aktuelle Verkehrslage.`);
    let skip: NonNullable<Snapshot["next"]>["skipSuggestion"] = null;
    if (assessment.status === "zu_spaet") {
      const alt = alternativeAfter(stops, next);
      skip = {
        reason: `Crew erreicht ${next.code} voraussichtlich ${formatDuration(-(assessment.bufferS ?? 0))} zu spät.`,
        alternativeStopId: alt?.id ?? null,
        alternativeEta: alt ? (stopViews.find((v) => v.id === alt.id)?.riderEta ?? null) : null,
      };
      warnings.push({ level: "critical", key: "crew-late", text: `${skip.reason} ${alt ? `Bestätigte Alternative: ${alt.code} ${alt.name}.` : "Keine bestätigte Alternative!"}` });
    } else if (assessment.departNow && !arrivedAt) {
      warnings.push({ level: "warn", key: "depart", text: `Crew jetzt abfahren zu ${next.code}.` });
    }
    nextView = {
      stopId: next.id,
      riderDistM: Math.max(0, stopM(next) - riderM),
      riderAirM: riderDev?.position && next.rider ? haversineM(riderDev.position, next.rider) : null,
      riderEta: nv.riderEta,
      car: {
        leg: leg ? legView(leg) : null,
        remainingM: rem ? rem.remainingM : arrivedAt ? 0 : null,
        airM: carPos && next.parking ? haversineM(carPos, next.parking) : null,
        arrivedAt,
        assessment,
      },
      skipSuggestion: skip,
    };
  } else if (route) {
    warnings.push({ level: "warn", key: "no-next", text: "Kein bestätigter nächster Stopp (Parkpin + Treffpunkt fehlen?)." });
  }
  for (const l of legs) if (!l.ok) {
    routingOk = false;
    routingError = l.error;
  }
  const unconfirmedAhead = stops.filter((s) => s.active && s.kind === "planned" && !["confirmed", "done", "skipped"].includes(s.status) && stopM(s) > riderM);
  if (unconfirmedAhead.length)
    warnings.push({ level: "info", key: "unconfirmed", text: `${unconfirmedAhead.length} geplante Stopps sind noch nicht bestätigt (${unconfirmedAhead.map((s) => s.code).join(", ")}).` });
  const notOnRoute = stops.filter((s) => s.rider && route && s.routeVersionId && s.routeVersionId !== route.id);
  if (notOnRoute.length)
    warnings.push({ level: "warn", key: "route-changed", text: `Route geändert: ${notOnRoute.map((s) => s.code).join(", ")} gegen neue GPX prüfen.` });

  // ---------- Rennkennzahlen ----------
  const finishEta = etaFn && route ? etaFn(route.stats.totalM) : null;
  const targetAt = startedAt ? startedAt + project.targetDurationS * 1000 : null;
  const pois = route
    ? (await db.query<Record<string, unknown>>(`select * from route_pois where project_id=$1 order by route_m nulls last`, [projectId])).map((p) => ({
        id: p.id as string,
        kind: p.kind as string,
        name: p.name as string,
        note: (p.note as string) ?? null,
        lat: p.lat as number,
        lon: p.lon as number,
        m: (p.route_m as number) ?? null,
        severity: p.severity as string,
        isDemo: p.is_demo as boolean,
      }))
    : [];
  const nextPassPoi = pois.filter((p) => p.kind === "pass" && p.m != null && p.m > riderM).sort((a, b) => a.m! - b.m!)[0];
  const gaps = route ? longGaps(stops, route.stats.totalM, S.longGapKm * 1000) : [];
  const gap = gaps.find((g) => g.toM > riderM) ?? null;
  if (gap && gap.fromM - riderM < 40000 && gap.fromM >= riderM - 1000)
    warnings.push({ level: "info", key: "long-gap", text: `Langer Abschnitt ohne Support (${km(gap.gapM, 0)}) ab ${gap.before ? gap.before.code : "Start"} – dort komplett versorgen.` });

  // ---------- Verpflegung ----------
  let fuel: Snapshot["fuel"] = null;
  if (sensitive) {
    const products = (await db.query<Record<string, unknown>>(`select * from fuel_products where project_id=$1 order by sort_order, name`, [projectId])).map((p) => ({
      id: p.id as string,
      name: p.name as string,
      kind: p.kind as string,
      carbsG: p.carbs_g as number,
      sodiumMg: p.sodium_mg as number,
      fluidMl: p.fluid_ml as number,
      unit: p.unit as string,
    }));
    const plans = await db.query<{ stop_id: string | null; targets: Partial<SectionTargets> }>(`select stop_id, targets from fuel_plans where project_id=$1`, [projectId]);
    const targetsFor = (stopId: string | null): SectionTargets => ({ ...S.fuel, ...(plans.find((p) => p.stop_id === stopId)?.targets ?? {}) });
    const hoRows = await db.query<Record<string, unknown>>(`select * from handovers where project_id=$1 order by label`, [projectId]);
    const handovers: HandoverView[] = hoRows.map((h) => ({
      id: h.id as string,
      stopId: h.stop_id as string,
      label: h.label as string,
      productId: (h.product_id as string) ?? null,
      plannedQty: h.planned_qty as number,
      actualQty: (h.actual_qty as number) ?? null,
      carbsG: h.carbs_g as number,
      sodiumMg: h.sodium_mg as number,
      fluidMl: h.fluid_ml as number,
      confirmedAt: h.confirmed_at ? (h.confirmed_at as Date).getTime() : null,
    }));
    const inv = await db.query<{ product_id: string; initial_qty: number }>(`select product_id, initial_qty from inventory where project_id=$1`, [projectId]);
    const inventory = inv.map((i) => {
      const p = products.find((x) => x.id === i.product_id);
      const handed = handovers.filter((h) => h.productId === i.product_id).reduce((a, h) => a + (h.actualQty ?? 0), 0);
      return { productId: i.product_id, name: p?.name ?? "?", unit: p?.unit ?? "", initial: i.initial_qty, handed, remaining: i.initial_qty - handed };
    });
    for (const i of inventory) if (i.remaining <= 1 && i.initial > 0) warnings.push({ level: "warn", key: `inv-${i.productId}`, text: `Restbestand im Auto knapp: ${i.name} (${i.remaining}).` });

    let current: NonNullable<Snapshot["fuel"]>["current"] = null;
    let nextSection: NonNullable<Snapshot["fuel"]>["nextSection"] = null;
    if (next && etaFn) {
      const lastStop = [...stops].filter((s) => s.riderDepartedAt && stopM(s) <= riderM + 200).sort((a, b) => stopM(b) - stopM(a))[0] ?? null;
      const since = lastStop?.riderDepartedAt ?? startedAt ?? now;
      const nextEta = stopViews.find((v) => v.id === next.id)?.riderEta;
      const remainingS = nextEta ? Math.max(0, (nextEta.mid - now) / 1000) : 0;
      const t = targetsFor(lastStop?.id ?? null);
      const handedRows = lastStop ? handovers.filter((h) => h.stopId === lastStop.id) : [];
      const handed = handedRows.reduce(
        (a, h) => ({ carbsG: a.carbsG + (h.actualQty ?? 0) * h.carbsG, fluidMl: a.fluidMl + (h.actualQty ?? 0) * h.fluidMl, sodiumMg: a.sodiumMg + (h.actualQty ?? 0) * h.sodiumMg }),
        { carbsG: 0, fluidMl: 0, sodiumMg: 0 },
      );
      const elapsed = Math.max(0, (now - since) / 1000);
      const rc = lastStop && handedRows.some((h) => h.actualQty != null) ? rangeCheck(handed, elapsed, remainingS, t) : null;
      current = { fromStopId: lastStop?.id ?? null, toStopId: next.id, need: sectionNeed(elapsed + remainingS, t), handed, rangeOk: rc ? rc.ok : true, message: rc?.message ?? null };
      if (rc && !rc.ok) warnings.push({ level: "warn", key: "range", text: rc.message! });
      // Abschnitt ab nächstem Stopp bis zum übernächsten nutzbaren Stopp (oder Ziel)
      const after = stops.filter((s) => isUsable(s) && stopM(s) > stopM(next) + 100).sort((a, b) => stopM(a) - stopM(b))[0] ?? null;
      const toM = after ? stopM(after) : route!.stats.totalM;
      const e1 = etaFn(stopM(next));
      const e2 = etaFn(toM);
      if (e1 && e2) {
        const dur = (e2.mid - e1.mid) / 1000 - next.maxStopMin * 60 + (after ? 0 : 0);
        const tt = targetsFor(next.id);
        const need = sectionNeed(Math.max(0, dur), tt);
        const pack = buildPackage(need, tt);
        nextSection = { stopId: next.id, toStopId: after?.id ?? null, need, pack };
        for (const w of pack.warnings) warnings.push({ level: "warn", key: "pack", text: `Abschnitt ab ${next.code}: ${w}` });
      }
    }
    fuel = { current, nextSection, handovers, inventory, products };
  }

  // ---------- Nachrichten ----------
  let messages: Snapshot["messages"] = [];
  if (can(role, "messages.read")) {
    const rows = await db.query<Record<string, unknown>>(`select * from messages where project_id=$1 order by created_at desc limit 60`, [projectId]);
    const ids = rows.map((r) => r.id as string);
    const acks = ids.length
      ? await db.query<{ message_id: string; user_id: string; display_name: string; at: Date }>(
          `select a.message_id, a.user_id, u.display_name, a.at from message_acks a join users u on u.id=a.user_id where a.message_id = any($1::uuid[])`,
          [ids],
        )
      : [];
    messages = rows.map((r) => {
      const a = acks.filter((x) => x.message_id === r.id).map((x) => ({ userId: x.user_id, name: x.display_name, at: x.at.getTime() }));
      const mv = {
        id: r.id as string,
        code: r.code as MessageCode,
        body: (r.body as string) ?? null,
        senderLabel: r.sender_label as string,
        senderRole: r.sender_role as string,
        senderUserId: (r.sender_user_id as string) ?? null,
        stopId: (r.stop_id as string) ?? null,
        createdAt: (r.created_at as Date).getTime(),
        receivedAt: (r.received_at as Date).getTime(),
        acks: a,
      };
      return { ...mv, delivery: deliveryState({ receivedAt: mv.receivedAt, acks: a, senderUserId: mv.senderUserId ?? "" }) };
    });
    const sos = messages.find((m) => m.code === "SOS" && !m.acks.length);
    if (sos) warnings.unshift({ level: "critical", key: "sos", text: `SOS von ${sos.senderLabel} – sofort Funk/Telefon! Notruf 144/112 selbst wählen, falls nötig.` });
    // Neue, noch von niemandem quittierte Nachrichten gut sichtbar im Einsatz-Bereich (60 min lang)
    for (const m of messages) {
      if (m.code === "SOS" || m.acks.length || now - m.createdAt > 60 * 60_000) continue;
      const t = MESSAGE_TEMPLATES[m.code];
      warnings.push({
        level: t.severity === "critical" ? "critical" : "warn",
        key: `msg-${m.id}`,
        text: `Nachricht von ${m.senderLabel} (${formatClock(m.createdAt)}): ${t.radio.replace("Sx", stops.find((x) => x.id === m.stopId)?.code ?? "")}${m.body ? ` – ${m.body}` : ` – ${t.meaning}`}. Im Reiter „Nachrichten“ quittieren.`,
      });
    }
  }

  // ---------- Notfall ----------
  let emergency: Snapshot["emergency"] = null;
  const country: "CH" | "FR" = borderKm != null && riderM >= borderKm * 1000 ? "FR" : "CH";
  if (sensitive) {
    const radio = await db.one<{ at: Date; actor_label: string | null }>(
      `select at, actor_label from audit_events where project_id=$1 and action='radio_contact' order by at desc limit 1`,
      [projectId],
    );
    const contacts = await db.query<{ display_name: string; role: string; phone: string | null }>(
      `select u.display_name, m.role, m.phone from memberships m join users u on u.id=m.user_id where m.project_id=$1 and m.role <> 'guest' and m.revoked_at is null order by m.role`,
      [projectId],
    );
    const usable = stops.filter(isUsable).sort((a, b) => stopM(a) - stopM(b));
    emergency = {
      riderLastFix: riderDev?.position ?? null,
      riderLastM: progress?.m ?? null,
      lastRadioAt: radio ? radio.at.getTime() : null,
      lastRadioBy: radio?.actor_label ?? null,
      nextReachableStopId: usable.find((s) => stopM(s) >= riderM - 100 && s.status !== "done")?.id ?? null,
      prevReachableStopId: [...usable].reverse().find((s) => stopM(s) < riderM - 100)?.id ?? null,
      contacts: contacts.map((c) => ({ name: c.display_name, role: c.role, phone: c.phone })),
      backup: S.backupContact,
      notes: S.emergencyNotes,
      country,
    };
  }

  const audit = sensitive
    ? (await db.query<{ at: Date; actor_label: string | null; action: string; details: unknown }>(
        `select at, actor_label, action, details from audit_events where project_id=$1 order by at desc limit 30`,
        [projectId],
      )).map((a) => ({ at: a.at.getTime(), actor: a.actor_label, action: a.action, details: a.details }))
    : [];

  if (project.isDemo)
    warnings.push({ level: "info", key: "demo", text: route && !route.isDemo ? "DEMO-MODUS: Die Fahrer-GPX ist echt. Stopps, Pins, Positionen und Autostrecken sind fiktiv." : "DEMO-MODUS: Route, Pins, Positionen und Autostrecken sind fiktiv." });

  const snapshot: Snapshot = {
    generatedAt: now,
    project: { id: project.id, name: project.name, isDemo: project.isDemo, plannedStartAt: project.plannedStartAt, targetDurationS: project.targetDurationS, settings: sensitive ? S : { ...S, backupContact: null, emergencyNotes: "" } },
    me: { id: me.id, displayName: me.displayName, role, permissions: [...ROLE_PERMISSIONS[role]] },
    clock,
    route: route
      ? { id: route.id, version: route.version, isDemo: route.isDemo, filename: route.originalFilename, label: route.label, stats: route.stats, display: route.display, profile: route.profile, warnings: route.warnings }
      : null,
    pois,
    stops: stopViews,
    devices: deviceViews,
    progress,
    race: {
      startedAt,
      elapsedS,
      movingS,
      standS: elapsedS != null && movingS != null ? Math.max(0, elapsedS - movingS) : null,
      finishEta,
      deltaVsTargetS: finishEta && targetAt ? (finishEta.mid - targetAt) / 1000 : null,
      paceRatio,
      paceCoveredM: paceCovered,
      nextPass: nextPassPoi ? { name: nextPassPoi.name, inM: nextPassPoi.m! - riderM, ele: route?.index.eleAt(nextPassPoi.m!) ?? null } : null,
      lastSafeSupport: gap ? { stopId: gap.before?.id ?? null, stopCode: gap.before?.code ?? null, gapM: gap.gapM, fromM: gap.fromM, toM: gap.toM } : null,
      country,
      assumptions,
    },
    next: nextView,
    plannedLegs: legs.map(legView),
    routing: { provider: router.name, trafficAware: router.trafficAware, isDemo: router.isDemo, ok: routingOk, error: routingError },
    fuel,
    messages,
    warnings,
    emergency,
    audit,
  };
  return role === "guest" ? redactForSpectator(snapshot, route ? (m) => route.index.pointAt(m) : null) : snapshot;
}

/**
 * Zuschauer (Gast-Link): nur Fahrer-Fortschritt auf der Route. Kein Begleitauto, keine
 * Treffpunkt-/Parkplatz-Koordinaten, keine Nachrichten, Warnungen, Notfalldaten oder Protokolle.
 */
export function redactForSpectator(s: Snapshot, pointAt: ((m: number) => { lat: number; lon: number } | null) | null): Snapshot {
  return {
    ...s,
    route: s.route ? { ...s.route, filename: "route.gpx", label: null, warnings: [] } : null,
    pois: s.pois.filter((p) => p.kind === "pass"),
    devices: s.devices
      .filter((d) => d.role === "rider")
      .slice(0, 1)
      .map((d) => ({ ...d, label: "Fahrer", personName: null, source: "app", trail: d.trail.slice(-20), position: d.position ? { ...d.position, batteryPct: null, source: "app" } : null })),
    stops: s.stops.map((st) => ({ ...st, rider: null, parking: null, riderPrecision: "none", parkingPrecision: "none", crewArrivedAt: null, plannedCrewEta: null, isDemoPin: false, estimatedPoint: (() => { const p = pointAt?.(st.m); return p ? { lat: p.lat, lon: p.lon } : null; })() })),
    next: null,
    plannedLegs: [],
    fuel: null,
    messages: [],
    warnings: [],
    emergency: null,
    audit: [],
    race: { ...s.race, lastSafeSupport: null, assumptions: [] },
  };
}

export type { Stop };
