import type { MetadataRoute } from "next";
import { appColor, appIcons, appName, shortName } from "../pwa.ts";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: appName,
    short_name: shortName,
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: appColor,
    background_color: appColor,
    icons: [...appIcons],
  };
}
