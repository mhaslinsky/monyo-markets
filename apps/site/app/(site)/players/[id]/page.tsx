import { ProfilePage, profileMetadata } from "../profile-page.tsx";

export const generateMetadata = profileMetadata;

export default function Player() {
  return <ProfilePage />;
}
