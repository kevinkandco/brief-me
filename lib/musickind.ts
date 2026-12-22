/** The two kinds of music you can pick. */
export type Kind = "playlist" | "album";
export const kindOf = (c: { uri: string } | null | undefined): Kind => (c?.uri.startsWith("spotify:album:") ? "album" : "playlist");
