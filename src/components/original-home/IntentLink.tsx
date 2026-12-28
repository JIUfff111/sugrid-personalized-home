import Link from "next/link";
import { useState, type ComponentProps } from "react";

// A directory or a filtered table can expose dozens of URL variants at once.
export function IntentLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const [target, setTarget] = useState<string>();
  const prepare = () => setTarget(href);
  return <Link scroll={false} {...props} href={href} prefetch={target === href} onMouseEnter={prepare} onFocus={prepare} />;
}
