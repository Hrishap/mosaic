import type { ButtonHTMLAttributes } from "react";
import styles from "./Button.module.css";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: 32 | 40 | 46;
  variant?: "default" | "primary" | "amber" | "danger";
};

export function Button({ size = 40, variant = "default", className, type = "button", ...rest }: ButtonProps) {
  const cls = [styles.btn, styles[`s${size}`], variant !== "default" && styles[variant], className];
  return <button {...rest} type={type} className={cls.filter(Boolean).join(" ")} />;
}
