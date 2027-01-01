// Keep surface, ink and action colors independent. A white button label
// must stay white even when a white card becomes a dark surface.
const palette = {
  backgroundColor: {
    white: "surface",
    "gray-50": "subtle", "slate-50": "subtle",
    "gray-100": "raised", "slate-100": "raised",
    "gray-200": "selected", "slate-200": "selected", "gray-300": "selected",
    "gray-400": "#475569", "green-400": "#166534",
    "green-600": "#167044", "emerald-600": "#047857", "blue-500": "#1d4ed8",
    "orange-500": "brand", "orange-600": "#9a3412", "orange-900": "sidebar",
    "gray-900": "strong", "gray-800": "strongHover",
  },
  textColor: { black: "ink" },
  borderColor: { DEFAULT: "line", "gray-200":"line", "gray-300":"line", "slate-300":"line", black:"ink" },
  divideColor: { DEFAULT: "line" },
};
for (const hue of ["slate","gray"]) {
  for (const n of [400,500,600,700,800,900])
    palette.textColor[hue+"-"+n] = n<=500 ? "muted" : n<=700 ? "secondary" : "ink";
}
for (const [name,hues] of Object.entries({
  info:["blue"], success:["green","emerald"], warning:["orange","yellow","amber"], danger:["red"],
})) {
  for (const hue of hues) {
    for(const n of [50,100,300]) palette.backgroundColor[hue+"-"+n] = name+"Bg";
    for(const n of [600,700,800,900]) palette.textColor[hue+"-"+n] = name;
    for(const n of [100,200]) palette.borderColor[hue+"-"+n] = name+"Line";
  }
}
for (const group of Object.values(palette)) {
  for (const [key,value] of Object.entries(group))
    if (!value.startsWith("#")) group[key] = "rgb(var(--ui-"+value+") / <alpha-value>)";
}

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx}",
    "./src/**/*.{js,ts,jsx,tsx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: palette,
    fontFamily:{
      Poppins: ["var(--font-poppins)"],
    }
  },
  darkMode: 'class',
  plugins: [],
}

