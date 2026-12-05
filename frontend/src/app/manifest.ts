import type { MetadataRoute } from "next";

// Makes the site installable ("Add to Home Screen") on phones and tablets.
// Next.js serves this at /manifest.webmanifest and links it from every page.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Linkpii Church Management",
    short_name: "Linkpii",
    description:
      "Attendance, tithes, visitors, and membership management for your congregation.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#faf8f7",
    theme_color: "#9b6308",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
