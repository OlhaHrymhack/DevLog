import { cva } from "class-variance-authority";

export const sectionStyles = "flex flex-col gap-2 border-t border-border pt-3";
export const titleStyles = "m-0 text-sm font-medium text-fg";
export const textStyles = "m-0 text-sm leading-normal text-fg-muted";
export const errorStyles = "m-0 text-sm leading-normal text-destructive";
export const rowStyles = "flex flex-wrap items-center gap-1.5";
export const delayStyles = cva(
  "inline-flex min-h-9 items-center rounded-full border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  {
    variants: {
      active: {
        true: "border-ai-border bg-ai-bg font-medium text-ai",
        false: "border-border bg-transparent text-fg-muted hover:text-fg",
      },
    },
  },
);
