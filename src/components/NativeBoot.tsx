"use client";
import { useEffect } from "react";
import { isNative, resumeIfOn } from "@/lib/client/native";

/** In der nativen App: eingeschaltetes Standort-Senden nach App-Start wieder aufnehmen. */
export function NativeBoot() {
  useEffect(() => {
    if (isNative()) {
      document.documentElement.dataset.native = "1";
      void resumeIfOn();
    }
  }, []);
  return null;
}
