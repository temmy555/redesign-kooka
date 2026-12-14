import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KOOKA Staff Operations",
    short_name: "KOOKA Staff",
    description: "Operasional dan absensi karyawan KOOKA Residence Surabaya.",
    id: "/staff",
    start_url: "/staff",
    scope: "/staff",
    display: "fullscreen",
    background_color: "#f3f0e8",
    theme_color: "#123f35",
    orientation: "any",
    icons: [
      {
        src: "/icons/kooka-staff-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/kooka-staff-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
