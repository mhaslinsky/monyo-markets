import { ProfilePage } from "../players/profile-page.tsx";
import { RefreshOnShow } from "./refresh-on-show.tsx";

export const metadata = { title: "Me · Monyo Markets" };

export default function Me() {
  return <><ProfilePage own /><RefreshOnShow /></>;
}
