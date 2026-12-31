import { createElement } from "react";
export default function Image({ unoptimized, ...props }) {
  return createElement("img", props);
}
