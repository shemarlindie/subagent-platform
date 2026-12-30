import type {
  ButtonProps,
  ElementConstructor,
  ElementTable,
  RenderChildren,
  RenderSurface,
  SelectProps,
  SvgProps,
} from "claude-code";

import { surfaceElements, takeText, view } from "./view.ts";

/** Text within the engine's rules, however deeply it nests. */
function drawn(children: RenderChildren): RenderChildren {
  if (typeof children === "string") return takeText(children);
  if (Array.isArray(children)) return children.map(drawn);

  return children;
}

// The surface's elements as components, usable in any module while drawing.

/** A container. One that shrinks can get narrower than its longest word. */
export const Box: ElementTable["Box"] = (props) =>
  surfaceElements().Box(props.flexShrink ? { minWidth: 0, ...props } : props);

export const Text: ElementTable["Text"] = (props) =>
  surfaceElements().Text({ ...props, children: drawn(props.children) });

export type PressProps = {
  /** Identifies the button among its siblings and across drawings. */
  id: string;
  label: string;
  /** Ignores presses, since the engine has no disabled state. */
  disabled?: boolean;
  onPress: (surface: RenderSurface) => unknown;
};

/** Route every press through the controller for error reporting. */
export const Button: ElementConstructor<
  PressProps & Pick<ButtonProps, "plain" | "variant" | "dimColor">
> = ({ id, label, onPress, disabled, ...props }) =>
  surfaceElements().Button({
    ...props,
    key: id,
    label: takeText(label),
    onPress: view().controller.handle(
      async ({ surface }: { surface: RenderSurface }) => {
        if (!disabled) await onPress(surface);
      },
    ),
  });

export const Input: ElementTable["Input"] = (props) =>
  surfaceElements().Input({
    ...props,
    ...(props.value === undefined ? {} : { value: takeText(props.value) }),
  });

type MenuProps = Pick<SelectProps, "key" | "value" | "options"> & {
  onSelect: (value: string) => unknown;
};

export const Select: ElementConstructor<MenuProps> = (props) =>
  surfaceElements().Select({
    ...props,
    onSelect: view().controller.handle(async (value: string) =>
      props.onSelect(value),
    ),
    options: props.options.map(({ value, label }) => ({
      value,
      label: takeText(label ?? value),
    })),
  });

export const Link: ElementTable["Link"] = (props) =>
  surfaceElements().Link(props);

export const Code: ElementTable["Code"] = (props) =>
  surfaceElements().Code({ ...props, source: takeText(props.source) });

export const Markdown: ElementTable["Markdown"] = (props) =>
  surfaceElements().Markdown({ ...props, text: takeText(props.text) });

export const Progress: ElementTable["Progress"] = (props) =>
  surfaceElements().Progress(props);

export const Image: ElementTable["Image"] = (props) =>
  surfaceElements().Image(props);

export function Svg(props: SvgProps) {
  const table = surfaceElements();

  return "Svg" in table ? table.Svg(props) : null;
}
