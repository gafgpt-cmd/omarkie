import { useCallback, type HTMLAttributes, type MouseEvent, type RefObject } from "react";
import { htmlFragment } from "../editor/htmlFragment.ts";

type Props = Omit<HTMLAttributes<HTMLElement>, "children" | "dangerouslySetInnerHTML"> & {
  as?: "article" | "blockquote" | "div" | "q" | "section" | "span" | "summary";
  html: string;
  ref?: RefObject<HTMLElement | null>;
};

export function RenderedHtml({ as: Tag = "div", html, ref, onClick, ...props }: Props) {
  const mount = useCallback((element: HTMLElement | null) => {
    if (element) element.replaceChildren(htmlFragment(html, element));
    if (ref) ref.current = element;
  }, [html, ref]);
  const click = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (link && !link.getAttribute("href")!.startsWith("#")) event.preventDefault();
    onClick?.(event);
  };
  return <Tag {...props} onClick={click} ref={mount} />;
}
