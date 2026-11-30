export type Brand = "netflix" | "spotify" | "icloud";

/** The real marks (Simple Icons paths), each on its own plate: Netflix red on black, Spotify green on white, iCloud white on blue. */
const MARKS: Record<Brand, { plate: string; fill: string; d: string }> = {
  netflix: { plate: "bl nf", fill: "#E50914", d: "m5.398 0l8.348 23.602c2.346.059 4.856.398 4.856.398L10.113 0zm8.489 0v9.172l4.715 13.33V0zM5.398 1.5V24c1.873-.225 2.81-.312 4.715-.398V14.83z" },
  spotify: { plate: "bl sp", fill: "#1ED760", d: "M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12s12-5.4 12-12S18.66 0 12 0m5.521 17.34c-.24.359-.66.48-1.021.24c-2.82-1.740-6.36-2.101-10.561-1.141c-.418.122-.779-.179-.899-.539c-.12-.421.18-.78.54-.9c4.56-1.021 8.52-.6 11.64 1.32c.42.18.479.659.301 1.02m1.44-3.3c-.301.42-.841.6-1.262.3c-3.239-1.98-8.159-2.58-11.939-1.38c-.479.12-1.02-.12-1.14-.6s.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2m.12-3.36C15.24 8.4 8.82 8.16 5.160 9.301c-.6.179-1.2-.181-1.38-.721c-.18-.601.18-1.2.72-1.381c4.26-1.26 11.28-1.02 15.721 1.621c.539.3.719 1.020.419 1.56c-.299.421-1.02.599-1.559.3" },
  icloud: { plate: "bl ic", fill: "#fff", d: "M13.762 4.29a6.51 6.51 0 0 0-5.669 3.332a3.6 3.6 0 0 0-1.558-.36a3.57 3.57 0 0 0-3.516 3A4.92 4.92 0 0 0 0 14.796a4.92 4.92 0 0 0 4.92 4.914a5 5 0 0 0 .617-.045h14.42c2.305-.272 4.041-2.258 4.043-4.589v-.009a4.594 4.594 0 0 0-3.727-4.508a6.51 6.51 0 0 0-6.511-6.27z" },
};

export function BrandMark({ brand }: { brand: Brand }) {
  const { plate, fill, d } = MARKS[brand];
  return <span className={`kf-ch ${plate}`} aria-hidden="true"><svg viewBox="0 0 24 24"><path fill={fill} d={d} /></svg></span>;
}
