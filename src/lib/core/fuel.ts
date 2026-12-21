/**
 * Verpflegungsrechnung. Richtwerte zur Planung – keine medizinische Empfehlung,
 * keine Trinkpflicht. Alle Werte sind pro Projekt/Abschnitt editierbar.
 */
export type ProductKind = "gel" | "chew" | "drink_mix" | "electrolyte" | "water" | "food" | "other";

export interface FuelProduct {
  id: string;
  name: string;
  kind: ProductKind;
  carbsG: number; // pro Einheit (bei drink_mix: pro Flasche gemäss Dosierung)
  sodiumMg: number; // pro Einheit
  fluidMl: number; // pro Einheit (Flasche)
  unit: string;
}

export interface SectionTargets {
  carbsPerH: number; // g/h
  fluidMlPerHMin: number;
  fluidMlPerHMax: number;
  sodiumMgPerL: number;
  bottleMl: number;
  drinkCarbsPerBottleG: number;
  tabletsPerBottle: number;
  maxBottlesOnBike: number;
  reserveSmallUnits: number; // zusätzliche Reserve (z. B. 1 × 30-g-Einheit)
}

export const DEFAULT_TARGETS: SectionTargets = {
  carbsPerH: 84,
  fluidMlPerHMin: 500,
  fluidMlPerHMax: 700,
  sodiumMgPerL: 667,
  bottleMl: 750,
  drinkCarbsPerBottleG: 45,
  tabletsPerBottle: 1,
  maxBottlesOnBike: 2,
  reserveSmallUnits: 0,
};

export const PRODUCT_TEMPLATES: Omit<FuelProduct, "id">[] = [
  { name: "PF 30 Gel", kind: "gel", carbsG: 30, sodiumMg: 0, fluidMl: 0, unit: "Gel" },
  { name: "PF 30 Chew", kind: "chew", carbsG: 30, sodiumMg: 0, fluidMl: 0, unit: "Chew" },
  { name: "PF 90 Gel", kind: "gel", carbsG: 90, sodiumMg: 0, fluidMl: 0, unit: "Gel" },
  { name: "Carb Only Drink Mix (Flasche)", kind: "drink_mix", carbsG: 45, sodiumMg: 0, fluidMl: 750, unit: "Flasche" },
  { name: "PH 1000 Tablette", kind: "electrolyte", carbsG: 0, sodiumMg: 500, fluidMl: 0, unit: "Tablette" },
  { name: "Wasser (Flasche)", kind: "water", carbsG: 0, sodiumMg: 0, fluidMl: 750, unit: "Flasche" },
];

export interface SectionNeed {
  durationS: number;
  carbsG: number;
  fluidMlMin: number;
  fluidMlMax: number;
  fluidMlTarget: number;
  sodiumMg: number;
}

export function sectionNeed(durationS: number, t: SectionTargets): SectionNeed {
  const h = Math.max(0, durationS) / 3600;
  const fluidMin = t.fluidMlPerHMin * h;
  const fluidMax = t.fluidMlPerHMax * h;
  const target = (fluidMin + fluidMax) / 2;
  return {
    durationS,
    carbsG: t.carbsPerH * h,
    fluidMlMin: fluidMin,
    fluidMlMax: fluidMax,
    fluidMlTarget: target,
    sodiumMg: (target / 1000) * t.sodiumMgPerL,
  };
}

export interface PackItem {
  label: string;
  qty: number;
  carbsG: number;
  sodiumMg: number;
  fluidMl: number;
  kind: ProductKind;
}

export interface Package {
  items: PackItem[];
  totals: { carbsG: number; sodiumMg: number; fluidMl: number };
  bottles: number;
  warnings: string[];
}

/**
 * Rundet den Bedarf auf ganze Einheiten:
 *  Flaschen (mit Drink-Mix + Tabletten), danach 90-g-Gels, Rest mit 30-g-Einheiten.
 * Beispiel 2,5 h bei 84 g/h und 600 ml/h → 2 Flaschen à 45 g + 1 Tablette, 1 × PF 90, 1 × PF 30
 *   = 210 g KH, 1,5 l, 1000 mg Natrium.
 */
export function buildPackage(need: SectionNeed, t: SectionTargets, smallUnitLabel = "PF 30 Gel oder Chew"): Package {
  const warnings: string[] = [];
  const bottles = Math.max(1, Math.ceil(need.fluidMlTarget / t.bottleMl - 0.05));
  const items: PackItem[] = [];
  items.push({
    label: `Flasche ${t.bottleMl} ml mit ${t.drinkCarbsPerBottleG} g Drink-Mix`,
    qty: bottles,
    carbsG: t.drinkCarbsPerBottleG,
    sodiumMg: 0,
    fluidMl: t.bottleMl,
    kind: "drink_mix",
  });
  if (t.tabletsPerBottle > 0)
    items.push({ label: "PH 1000 Tablette (500 mg Na)", qty: bottles * t.tabletsPerBottle, carbsG: 0, sodiumMg: 500, fluidMl: 0, kind: "electrolyte" });
  let rem = need.carbsG - bottles * t.drinkCarbsPerBottleG;
  const n90 = rem > 0 ? Math.floor(rem / 90) : 0;
  rem -= n90 * 90;
  const n30 = rem > 0.5 ? Math.ceil(rem / 30) : 0;
  if (n90) items.push({ label: "PF 90 Gel", qty: n90, carbsG: 90, sodiumMg: 0, fluidMl: 0, kind: "gel" });
  if (n30) items.push({ label: smallUnitLabel, qty: n30, carbsG: 30, sodiumMg: 0, fluidMl: 0, kind: "gel" });
  if (t.reserveSmallUnits > 0)
    items.push({ label: `Reserve: ${smallUnitLabel}`, qty: t.reserveSmallUnits, carbsG: 30, sodiumMg: 0, fluidMl: 0, kind: "gel" });
  const totals = items.reduce(
    (a, i) => ({ carbsG: a.carbsG + i.qty * i.carbsG, sodiumMg: a.sodiumMg + i.qty * i.sodiumMg, fluidMl: a.fluidMl + i.qty * i.fluidMl }),
    { carbsG: 0, sodiumMg: 0, fluidMl: 0 },
  );
  if (bottles > t.maxBottlesOnBike) {
    const coverH = (t.maxBottlesOnBike * t.bottleMl) / ((t.fluidMlPerHMin + t.fluidMlPerHMax) / 2);
    warnings.push(
      `Reichweite: ${bottles} Flaschen nötig, aber nur ${t.maxBottlesOnBike} am Rad. Flüssigkeit reicht ca. ${coverH.toFixed(1).replace(".", ",")} h – Wasserstelle/Zusatzstopp einplanen.`,
    );
  }
  return { items, totals, bottles, warnings };
}

/** Prüft, ob die tatsächlich übergebenen Mengen bis zum nächsten Stopp reichen (bei aktueller ETA). */
export function rangeCheck(
  handed: { carbsG: number; fluidMl: number },
  elapsedSinceHandoverS: number,
  remainingToNextS: number,
  t: SectionTargets,
): { ok: boolean; carbsShortG: number; fluidShortMl: number; message: string | null } {
  const need = sectionNeed(elapsedSinceHandoverS + remainingToNextS, t);
  const carbsShort = Math.max(0, need.carbsG - handed.carbsG);
  const fluidShort = Math.max(0, need.fluidMlMin - handed.fluidMl);
  const ok = carbsShort < 15 && fluidShort < 100;
  return {
    ok,
    carbsShortG: carbsShort,
    fluidShortMl: fluidShort,
    message: ok
      ? null
      : `Bei aktueller ETA reicht die Verpflegung voraussichtlich nicht: es fehlen ca. ${Math.round(carbsShort)} g KH und ${Math.round(fluidShort)} ml Flüssigkeit (Untergrenze).`,
  };
}
