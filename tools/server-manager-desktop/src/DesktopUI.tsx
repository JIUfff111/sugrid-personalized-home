import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { AlertTriangle, X } from "lucide-react";

export function Button({
  appearance = "secondary",
  icon,
  size,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  appearance?: "primary" | "secondary" | "subtle";
  icon?: ReactNode;
  size?: "small";
}) {
  return (
    <button type="button" className={`manager-button ${appearance} ${size ?? ""} ${className}`} {...props}>
      {icon}
      {children}
    </button>
  );
}

export function Badge({
  children,
  className = "",
}: {
  children: ReactNode;
  appearance?: string;
  className?: string;
}) {
  return <span className={`manager-badge ${className}`}>{children}</span>;
}

interface Confirmation {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
}

const ConfirmationContext = createContext<(options: Confirmation) => Promise<boolean>>(() =>
  Promise.resolve(false),
);

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Confirmation | null>(null);
  const resolver = useRef<((accepted: boolean) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  function finish(accepted: boolean) {
    dialog.current?.close();
    resolver.current?.(accepted);
    resolver.current = null;
    setPending(null);
  }

  useEffect(() => {
    if (pending) dialog.current?.showModal();
  }, [pending]);

  useEffect(
    () => () => {
      resolver.current?.(false);
    },
    [],
  );

  function confirm(options: Confirmation) {
    resolver.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setPending(options);
    });
  }

  return (
    <ConfirmationContext value={confirm}>
      {children}
      <dialog
        className="manager-confirmation"
        ref={dialog}
        onCancel={(event) => {
          event.preventDefault();
          finish(false);
        }}
        aria-labelledby="confirmation-title"
        aria-describedby="confirmation-description"
      >
        {pending && (
          <>
            <div className="confirmation-heading">
              <span className={pending.danger ? "confirmation-icon danger" : "confirmation-icon"}>
                <AlertTriangle size={22} />
              </span>
              <Button
                appearance="subtle"
                icon={<X size={18} />}
                aria-label="关闭确认"
                onClick={() => finish(false)}
              />
            </div>
            <h2 id="confirmation-title">{pending.title}</h2>
            <p id="confirmation-description">{pending.description}</p>
            <div className="confirmation-actions">
              <Button autoFocus onClick={() => finish(false)}>
                取消
              </Button>
              <Button
                appearance="primary"
                className={pending.danger ? "danger" : ""}
                onClick={() => finish(true)}
              >
                {pending.confirmLabel}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </ConfirmationContext>
  );
}

export function useConfirmation() {
  return useContext(ConfirmationContext);
}
