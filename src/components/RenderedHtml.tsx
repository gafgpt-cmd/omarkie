import { useCallback, type HTMLAttributes, type RefObject } from "react";
import { htmlFragment } from "../editor/htmlFragment.ts";

type Props = Omit<HTMLAttributes<HTMLElement>, "children" | "dangerouslySetInnerHTML"> & {
  as?: "article" | "blockquote" | "div" | "q" | "section" | "span" | "summary";
  html: string;
  ref?: RefObject<HTMLElement | null>;
};

export function RenderedHtml({ as: Tag = "div", html, ref, ...props }: Props) {
  const mount = useCallback((element: HTMLElement | null) => {
    if (element) element.replaceChildren(htmlFragment(html, element));
    if (ref) ref.current = element;
  }, [html, ref]);
  return <Tag {...props} ref={mount} />;
}
