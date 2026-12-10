import Link from "next/link.js";
import type { ReactNode } from "react";
import { adminPlayerPath, playerLinkClass, playerWithAvatarClass } from "@monyo-markets/contract/player-display";
import type { PlayerDisplay } from "@monyo-markets/contract/player-display";

export function Player({ player, avatarSize, avatarOnly, nameOnly, noLink, admin, firstName, ring, prefix, badge, className, linkClassName }: {
  player: PlayerDisplay;
  avatarSize?: "small";
  avatarOnly?: boolean;
  nameOnly?: boolean;
  noLink?: boolean;
  admin?: boolean;
  firstName?: boolean;
  ring?: boolean;
  prefix?: string;
  badge?: ReactNode;
  className?: string;
  linkClassName?: string;
}) {
  const { image, initials, classes, alt } = player.avatar;
  const avatarClass = [classes, avatarSize === "small" && "[--av-size:28px]!", ring && "av-ring"].filter(Boolean).join(" ");
  const avatar = !nameOnly && (image
    ? <img className={avatarClass} src={image} alt={avatarOnly ? alt : ""} referrerPolicy="no-referrer" />
    : <span className={avatarClass} aria-hidden="true">{initials}</span>);
  if (avatarOnly) return avatar;

  const name = `${prefix ?? ""}${firstName ? player.firstName : player.name}`;
  const content = nameOnly ? <>{name}{badge}</> : <>{avatar}<span>{name}{badge}</span></>;
  const href = noLink || (admin && player.id.length > 32) ? null
    : player.profilePath && (admin ? adminPlayerPath(player.id) : player.profilePath);
  const layout = [!nameOnly && playerWithAvatarClass, className].filter(Boolean).join(" ");
  return href ? <Link className={[playerLinkClass, layout, linkClassName].filter(Boolean).join(" ")} href={href}>{content}</Link>
    : <span className={layout || undefined}>{content}</span>;
}
