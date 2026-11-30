import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { language, t } from "./i18n.ts";

type WidgetKey = "Font picker" | "Canvas board menu" | "Shade {{number}}";
export function nativeWidgetT(key: WidgetKey, number?: number): string {
  // Excalidraw does not support Catalan; its adapted controls follow its English fallback.
  return t(key, { lng: language === "ca" ? "en" : language, number });
}

type FontButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: ReactNode;
  testId?: string;
  active?: boolean;
  standalone?: boolean;
};
export const NativeFontPickerButton = forwardRef<HTMLButtonElement, FontButtonProps>(function NativeFontPickerButton(
  { icon, title, className, testId, active, standalone, onKeyDown, ...props }, ref,
) {
  return <button {...props} ref={ref} type="button" title={title} data-testid={testId}
    onKeyDown={event => {
      onKeyDown?.(event);
      if (event.key === " ") event.stopPropagation();
    }}
    className={`${className ?? ""}${standalone ? " standalone" : ""}${active ? " active" : ""}`.trim()}>{icon}</button>;
});
