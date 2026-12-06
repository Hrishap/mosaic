import type { ButtonHTMLAttributes, Ref } from "react";
import styles from "./Button.module.css";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: 32 | 40 | 46;
  variant?: "default" | "primary" | "amber" | "danger";
  ref?: Ref<HTMLButtonElement>; // React 19 passes it through props
};

export function Button({ size = 40, variant = "default", className, type = "button", ...rest }: ButtonProps) {
  const cls = [styles.btn, styles[`s${size}`], variant !== "default" && styles[variant], className];
  return <button {...rest} type={type} className={cls.filter(Boolean).join(" ")} />;
}
