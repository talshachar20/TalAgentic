import type { Config } from "tailwindcss";

const v = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Colors resolve to CSS variables (see globals.css) so the theme can switch
      colors: {
        calm: {50: v("calm-50"), 100: v("calm-100"), 200: v("calm-200"), 300: v("calm-300"), 400: v("calm-400"), 500: v("calm-500"), 600: v("calm-600"), 700: v("calm-700"), 800: v("calm-800"), 900: v("calm-900")},
        sand: {50: v("sand-50"), 100: v("sand-100"), 200: v("sand-200"), 300: v("sand-300"), 400: v("sand-400"), 500: v("sand-500"), 600: v("sand-600"), 700: v("sand-700"), 800: v("sand-800"), 900: v("sand-900")},
        slate: {50: v("slate-50"), 100: v("slate-100"), 200: v("slate-200"), 300: v("slate-300"), 400: v("slate-400"), 500: v("slate-500"), 600: v("slate-600"), 700: v("slate-700"), 800: v("slate-800"), 900: v("slate-900")},
        amber: {50: v("amber-50"), 200: v("amber-200"), 300: v("amber-300"), 400: v("amber-400"), 600: v("amber-600"), 700: v("amber-700"), 800: v("amber-800"), 900: v("amber-900")},
        red: {50: v("red-50"), 100: v("red-100"), 400: v("red-400"), 500: v("red-500")},
        white: v("white"),
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      animation: {
        "fade-in": "fadeIn 0.4s ease-in-out",
        "slide-up": "slideUp 0.3s ease-out",
        "pulse-soft": "pulseSoft 2s ease-in-out infinite",
        "typing-dot": "typingDot 1.4s ease-in-out infinite",
      },
      keyframes: {
        fadeIn: {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        slideUp: {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        pulseSoft: {
          "0%, 100%": { opacity: "0.6" },
          "50%": { opacity: "1" },
        },
        typingDot: {
          "0%, 60%, 100%": { transform: "translateY(0)", opacity: "0.4" },
          "30%": { transform: "translateY(-4px)", opacity: "1" },
        },
      },
    },
  },
  plugins: [],
};

export default config;
