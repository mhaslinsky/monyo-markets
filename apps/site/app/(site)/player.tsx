import Link from "next/link.js";
import type { ReactNode } from "react";
import { adminPlayerPath, playerFrameClass, playerLinkClass, playerNameClass, playerWithAvatarClass } from "@monyo-markets/contract/player-display";
import type { PlayerDisplay } from "@monyo-markets/contract/player-display";

export function PlayerTitle({ player }: { player: PlayerDisplay }) {
  return player.flair?.title && <span className="player-title">{player.flair.title.label}</span>;
}

export function MarketPlayer({ player, prefix, className, linkClassName }: {
  player: PlayerDisplay; prefix?: string; className?: string; linkClassName?: string;
}) {
  return <Player player={player} cosmetics nameOnly={player.departed} prefix={prefix} className={className} linkClassName={linkClassName} />;
}

export function Player({ player, cosmetics, avatarSize, avatarOnly, nameOnly, noLink, admin, firstName, ring, prefix, badge, className, linkClassName }: {
  player: PlayerDisplay;
  cosmetics?: boolean;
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
  const flair = cosmetics ? player.flair : undefined;
  const frame = playerFrameClass(flair);
  const ink = playerNameClass(flair);
  const avatarClass = [classes, avatarSize === "small" && "[--av-size:28px]!", ring && "av-ring", frame].filter(Boolean).join(" ");
  const avatar = !nameOnly && (image
    ? (frame ? <span className={avatarClass}><img src={image} alt={avatarOnly ? alt : ""} referrerPolicy="no-referrer" /></span>
      : <img className={avatarClass} src={image} alt={avatarOnly ? alt : ""} referrerPolicy="no-referrer" />)
    : <span className={avatarClass} aria-hidden="true">{initials}</span>);
  if (avatarOnly) return avatar;

  const name = `${prefix ?? ""}${firstName ? player.firstName : player.name}`;
  const nameText = ink ? <span className={ink}>{name}</span> : name;
  const content = nameOnly ? <>{nameText}{badge}</> : <>{avatar}<span>{nameText}{badge}</span></>;
  const href = noLink || (admin ? player.id.length > 32 : cosmetics && player.departed) ? null
    : player.profilePath && (admin ? adminPlayerPath(player.id) : player.profilePath);
  const layout = [!nameOnly && playerWithAvatarClass, className].filter(Boolean).join(" ");
  return href ? <Link className={[playerLinkClass, layout, linkClassName].filter(Boolean).join(" ")} href={href}>{content}</Link>
    : <span className={layout || undefined}>{content}</span>;
}
