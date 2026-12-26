import type { ComponentProps } from "react";
import appMarkUrl from "../../../../assets/prod/app-icon.icon/Assets/text.svg";
import { cn } from "../lib/utils";

<<<<<<< HEAD
export function T3Wordmark(props: Omit<ComponentProps<"img">, "alt" | "src">) {
  return (
    <img {...props} src={appMarkUrl} alt="" className={cn("object-contain", props.className)} />
  );
}

const WORDMARK_NAME = "LibraOS";
const WORDMARK_QUALIFIER = "Next";

export function AgentDWordmark({ onBackdrop = false }: { readonly onBackdrop?: boolean }) {
  const muted = onBackdrop ? "text-white/70" : "text-muted-foreground";
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap font-medium tracking-tight">
      <span className="font-semibold">{WORDMARK_NAME}</span>{" "}
      <span className={muted}>{WORDMARK_QUALIFIER}</span>
    </span>
=======
import { T3_WORDMARK_PATH } from "./t3WordmarkPath";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={T3_WORDMARK_PATH} fill="currentColor" />
    </svg>
>>>>>>> upstream/main
  );
}
