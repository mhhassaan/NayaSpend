/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        "dark-blackberry": "var(--color-dark-blackberry)",
        blackberry: "var(--color-blackberry)",
        "hyper-white": "var(--color-hyper-white)",
        "silver-frost": "var(--color-silver-frost)",
        "deep-grey": "var(--color-deep-grey)",
        "mid-grey": "var(--color-mid-grey)",
        "lightest-grey": "var(--color-lightest-grey)",
        "electric-orange": "var(--color-electric-orange)",
        "hot-red": "var(--color-hot-red)",
        "deep-violet": "var(--color-deep-violet)",
        "vivid-violet": "var(--color-vivid-violet)",
        "light-purple": "var(--color-light-purple)",
        bubblegum: "var(--color-bubblegum)",
        // Semantic aliases referencing the CSS custom properties in
        // styles/tokens.css -- components should prefer these over raw
        // palette names, so a future re-theme only touches tokens.css.
        "bg-page": "var(--color-bg-page)",
        "bg-surface": "var(--color-bg-surface)",
        "bg-inverse": "var(--color-bg-inverse)",
        "text-primary": "var(--color-text-primary)",
        "text-secondary": "var(--color-text-secondary)",
        "text-inverse": "var(--color-text-inverse)",
        border: "var(--color-border)",
        accent: "var(--color-accent)",
        success: "var(--color-success)",
        warning: "var(--color-warning)",
        danger: "var(--color-danger)",
      },
      fontFamily: {
        display: ["Poppins", "Verdana", "sans-serif"],
        body: ["DM Sans", "sans-serif"],
      },
      borderRadius: {
        sm: "8px",
        md: "10px",
        lg: "16px",
        xl: "24px",
      },
    },
  },
  // hover: styles only apply where the device can really hover, so a tap on a
  // phone never leaves a row stuck in its hover state.
  future: { hoverOnlyWhenSupported: true },
  plugins: [],
};
