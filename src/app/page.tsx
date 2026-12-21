"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client/api";
import { ROLE_LABEL, type Role } from "@/lib/core/permissions";
import { landingFor } from "@/lib/client/nav";

interface Me {
  user: { displayName: string } | null;
  projects: Array<{ id: string; name: string; is_demo: boolean; role: Role }>;
}

export default function Home() {
  const [me, setMe] = useState<Me | null>(null);
  const router = useRouter();
  useEffect(() => {
    api<Me>("/api/auth/me")
      .then((m) => {
        if (!m.user) router.replace("/login");
        else if (m.projects.length === 1) router.replace(landingFor(m.projects[0].id, m.projects[0].role));
        else setMe(m);
      })
      .catch(() => router.replace("/login"));
  }, [router]);
  if (!me) return <div className="login muted">Lade …</div>;
  return (
    <div className="login">
      <h1>Projekte</h1>
      {me.projects.map((p) => (
        <Link key={p.id} href={landingFor(p.id, p.role)} className="card spread" style={{ textDecoration: "none" }}>
          <span>
            <b>{p.name}</b>
            <br />
            <span className="small muted">{ROLE_LABEL[p.role]}</span>
          </span>
          {p.is_demo && <span className="badge demo">DEMO</span>}
        </Link>
      ))}
      {!me.projects.length && <div className="card">Sie sind noch keinem Projekt zugewiesen. Bitte die Projektleitung um eine Einladung.</div>}
    </div>
  );
}
