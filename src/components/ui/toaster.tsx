import { useToast } from "@/hooks/use-toast";
import { Toast, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";

export function Toaster() {
  const { toasts } = useToast();

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
            </div>
            {action}
            {/* Eine Meldung, die stehen bleibt, braucht auch ohne Maus ein sichtbares Kreuz. */}
            <ToastClose className={props.duration === Infinity ? "right-0 top-0 p-4 opacity-100 group-[.destructive]:text-white" : undefined} />
          </Toast>
        );
      })}
      <ToastViewport />
    </ToastProvider>
  );
}
