import { Bot } from "lucide-react";
import Image from "next/image";
import type { User } from "../shared";

export default function Avatar({
  user,
  preview,
}: {
  user: User & { isBot?: boolean };
  preview?: string | null;
}) {
  const src =
    preview === undefined
      ? user.avatarId && "/api/avatars/" + user.avatarId
      : preview;
  return (
    <span className="avatar" aria-hidden="true">
      {src ? (
        <Image
          unoptimized
          src={src}
          alt=""
          width={160}
          height={160}
          draggable={false}
        />
      ) : user.isBot ? (
        <Bot size="70%" />
      ) : (
        Array.from(user.nickname)[0]?.toUpperCase()
      )}
    </span>
  );
}
