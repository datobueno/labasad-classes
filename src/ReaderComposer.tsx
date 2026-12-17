import React, { useId, useLayoutEffect, useRef } from "react";
import { Button } from "./make/components/ui/button";
import { cn } from "./make/lib/utils";
import arrowUp from "./assets/composer/arrow-up.svg";
import "./reader-composer.css";

type ReaderComposerProps = {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  disabled?: boolean;
  readOnly?: boolean;
  submitDisabled?: boolean;
  className?: string;
};

export function ReaderComposer({
  value,
  onValueChange,
  onSubmit,
  disabled = false,
  readOnly = false,
  submitDisabled = false,
  className,
}: ReaderComposerProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const canSubmit = Boolean(onSubmit && value.trim() && !disabled && !readOnly && !submitDisabled);

  useLayoutEffect(() => {
    const textarea = field.current;
    if (!textarea) return;
    textarea.style.height = "20px";
    textarea.style.height = `${Math.min(100, Math.max(20, textarea.scrollHeight))}px`;
  }, [value]);

  return (
    <form
      className={cn("reader-composer", className)}
      aria-label="Pregunta sobre el documento"
      data-disabled={disabled || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit?.(value.trim());
      }}
    >
      <textarea
        ref={field}
        rows={1}
        maxLength={4000}
        readOnly={readOnly}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSubmit) event.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder="Ask something"
        aria-label="Pregunta sobre el documento"
        aria-describedby={!onSubmit ? hintId : undefined}
        disabled={disabled}
      />
      <Button
        type="submit"
        variant="ghost"
        size="icon"
        className="reader-composer-submit"
        aria-label="Enviar pregunta"
        title={!onSubmit ? "El envío todavía no está disponible" : "Enviar pregunta"}
        disabled={!canSubmit}
      >
        <span className="reader-composer-submit-disc">
          <img src={arrowUp} alt="" width={20} height={20} />
        </span>
      </Button>
      {!onSubmit && <span id={hintId} className="reader-composer-hint">El campo es editable. El envío todavía no está disponible.</span>}
    </form>
  );
}
