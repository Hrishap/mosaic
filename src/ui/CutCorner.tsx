import type { ElementType, ReactNode } from "react";
import styles from "./CutCorner.module.css";

export function CutCorner({ size, as: Tag = "div", className, children }: {
  size: "s" | "m" | "l";
  as?: ElementType;
  className?: string;
  children?: ReactNode;
}) {
  return <Tag className={[styles[size], className].filter(Boolean).join(" ")}>{children}</Tag>;
}
