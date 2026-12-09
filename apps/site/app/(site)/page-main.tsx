import type { ReactNode } from "react";

export function PageMain({ children, id, className = "" }: { children: ReactNode; id?: string; className?: string }) {
  return <main id={id} tabIndex={-1} className={`main mx-auto max-w-[1240px] px-4 pt-4 pb-[104px] wide:px-6 wide:pt-6 wide:pb-14 ${className}`}>{children}</main>;
}
