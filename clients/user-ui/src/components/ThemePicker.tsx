"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun, ChevronDown } from "lucide-react";
import { useTheme } from "next-themes";

export default function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const choice = ready ? theme ?? "system" : "system";
  const Icon = choice === "system" ? Monitor : choice === "dark" ? Moon : Sun;
  return (
    <label className="relative inline-flex shrink-0 items-center gap-2 rounded-lg border border-white/30 bg-black/20 px-3 py-2 text-sm font-medium text-white hover:bg-black/30 focus-within:ring-2 focus-within:ring-white">
      <Icon size={16} aria-hidden />
      <span className="hidden sm:inline">{choice === "system" ? "Ikuti sistem" : choice === "dark" ? "Gelap" : "Terang"}</span>
      <ChevronDown size={14} aria-hidden />
      <select aria-label="Tema tampilan" className="absolute inset-0 w-full cursor-pointer opacity-0"
        value={choice} onChange={e => setTheme(e.target.value)}>
        <option value="system">Ikuti sistem</option>
        <option value="light">Terang</option>
        <option value="dark">Gelap</option>
      </select>
    </label>
  );
}
