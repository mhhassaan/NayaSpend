const art = import.meta.glob<string>("../../assets/landing/*.webp", { eager: true, import: "default" });

/** URL of a landing illustration, e.g. landingArt("tour-1"). */
export const landingArt = (name: string) => art[`../../assets/landing/${name}.webp`];
