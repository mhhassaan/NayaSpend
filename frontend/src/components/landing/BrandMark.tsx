/* Official marks, downloaded from Wikimedia Commons (upload.wikimedia.org). All three are tagged "Public domain" there
 * (simple shapes, below the threshold of originality) and "trademarked": the marks remain trademarks of their owners and are
 * shown only to identify those services in sample data.
 *   Netflix  File:Netflix_2016_N_logo.svg  https://commons.wikimedia.org/wiki/File:Netflix_2016_N_logo.svg
 *   Spotify  File:Spotify_icon.svg         https://commons.wikimedia.org/wiki/File:Spotify_icon.svg
 *   iCloud   File:ICloud_logo.svg          https://commons.wikimedia.org/wiki/File:ICloud_logo.svg */
import netflix from "../../assets/landing/logo-netflix.svg";
import spotify from "../../assets/landing/logo-spotify.svg";
import icloud from "../../assets/landing/logo-icloud.svg";

export type Brand = "netflix" | "spotify" | "icloud";

const MARKS: Record<Brand, { plate: string; src: string }> = {
  netflix: { plate: "nf", src: netflix },
  spotify: { plate: "sp", src: spotify },
  icloud: { plate: "ic", src: icloud },
};

export function BrandMark({ brand }: { brand: Brand }) {
  const { plate, src } = MARKS[brand];
  return <span className={`kf-ch ${plate}`} aria-hidden="true"><img src={src} alt="" /></span>;
}
