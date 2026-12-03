import { createElement, useCallback, type HTMLAttributes, type RefObject } from "react";
import { htmlFragment } from "../editor/htmlFragment.ts";

type Props<T extends HTMLElement> = Omit<HTMLAttributes<T>, "children" | "dangerouslySetInnerHTML"> & {
  as?: "article" | "blockquote" | "div" | "q" | "section" | "span" | "summary";
  html: string;
  ref?: RefObject<T | null>;
};

export function RenderedHtml<T extends HTMLElement>({ as = "div", html, ref, ...props }: Props<T>) {
  const mount = useCallback((element: T | null) => {
    if (element) element.replaceChildren(htmlFragment(html, element));
    if (ref) ref.current = element;
  }, [html, ref]);
  return createElement(as, { ...props, ref: mount });
}
