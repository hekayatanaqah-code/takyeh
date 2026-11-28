import { createRoot } from "react-dom/client";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";

let active = false;

/** Cancel/Escape never invokes the caller's mutation. Forms still require Save. */
export function confirmMediaRemoval(savedWithForm = true): Promise<boolean> {
  if (active) return Promise.resolve(false);
  active = true;
  return new Promise(resolve => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let finished = false;
    const finish = (confirmed: boolean) => {
      if (finished) return;
      finished = true;
      active = false;
      resolve(confirmed);
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    root.render(
      <AlertDialog open onOpenChange={open => { if (!open) finish(false); }}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد حذف الملف نهائياً</AlertDialogTitle>
            <AlertDialogDescription>
              هل تريد حذف هذا الملف؟ الحذف نهائي ولا يمكن التراجع عنه، وسيُزال من التخزين إذا لم يكن مستخدماً في سجل آخر.
              {savedWithForm && " يُنفّذ الحذف من التخزين بعد حفظ التعديلات بنجاح، وليس قبل ذلك."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel onClick={() => finish(false)}>إلغاء</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => finish(true)}>تأكيد الحذف</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );
  });
}
