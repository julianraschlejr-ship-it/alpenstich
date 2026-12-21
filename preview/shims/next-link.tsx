import type { AnchorHTMLAttributes, ReactNode } from "react";
import { setView } from "./player";
import { viewOf } from "./routes";

export default function Link({ href, children, ...rest }: { href: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const v = viewOf(href);
  return (
    <a
      {...rest}
      href={`#${v}`}
      onClick={(e) => {
        e.preventDefault();
        setView(v);
      }}
    >
      {children}
    </a>
  );
}
