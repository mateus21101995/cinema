import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cinema",
    short_name: "Cinema",
    lang: "pt",
    start_url: "/",
    display: "standalone",
    background_color: "#060a12",
    theme_color: "#060a12",
    icons: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
  };
}
