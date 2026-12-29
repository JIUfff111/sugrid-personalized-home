import { useLayoutEffect, useRef } from "react";
import { CommandType, createUniver, LocaleType, mergeLocales } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import { UniverSheetsFilterPreset } from "@univerjs/preset-sheets-filter";
import { UniverSheetsSortPreset } from "@univerjs/preset-sheets-sort";
import { UniverSheetsConditionalFormattingPreset } from "@univerjs/preset-sheets-conditional-formatting";
import core from "@univerjs/preset-sheets-core/locales/zh-CN";
import filter from "@univerjs/preset-sheets-filter/locales/zh-CN";
import sort from "@univerjs/preset-sheets-sort/locales/zh-CN";
import conditional from "@univerjs/preset-sheets-conditional-formatting/locales/zh-CN";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-filter/lib/index.css";
import "@univerjs/preset-sheets-sort/lib/index.css";
import "@univerjs/preset-sheets-conditional-formatting/lib/index.css";
import type { Snapshot } from "@/modules/workbooks/model";

const chinese = mergeLocales(core, filter, sort, conditional);
export type Capture = () => Promise<Snapshot>;
type Props = { initial: Snapshot; ready: (capture?: Capture) => void; changed: () => void; failed: () => void };

function portable(data: Snapshot) {
  return { ...data, resources: data.resources?.filter(resource => resource.name !== "SHEET_AuthzIoMockService_PLUGIN") };
}

export default function SheetEngine({ initial, ready, changed, failed }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const snapshot = useRef(initial);
  const suspended = useRef<Promise<void> | undefined>(undefined);
  useLayoutEffect(() => {
    const target = container.current!;
    let disposed = false;
    let suspend: (() => Promise<void>) | undefined;
    async function open() {
      await suspended.current;
      if (disposed) return;
      const { univer, univerAPI } = createUniver({
        locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: chinese },
        presets: [
          UniverSheetsCorePreset({ container: target, disableAutoFocus: true, ribbonType: "simple", formulaBar: true }),
          UniverSheetsFilterPreset(), UniverSheetsSortPreset(), UniverSheetsConditionalFormattingPreset(),
        ],
      });
      try {
        const book = univerAPI.createWorkbook(portable(structuredClone(snapshot.current)));
        const starting = univerAPI.addEvent(univerAPI.Event.SheetEditStarted, changed);
        const change = univerAPI.addEvent(univerAPI.Event.CommandExecuted, event => {
          if (event.type === CommandType.MUTATION && event.id.startsWith("sheet") && !event.options?.onlyLocal && !event.options?.fromFormula) changed();
        });
        async function capture() {
          if (book.isCellEditing() && !await book.endEditingAsync(true)) throw new Error("请先完成当前单元格输入");
          return portable(book.save());
        }
        ready(capture);
        // Hidden React activities drop effects but retain refs. Finish the live
        // editor before disposing and use its snapshot on the next activation.
        suspend = async () => {
          starting.dispose();
          change.dispose();
          ready(undefined);
          try { snapshot.current = await capture(); }
          catch { snapshot.current = portable(book.save()); }
          finally { univer.dispose(); }
        };
      } catch (error) {
        univer.dispose();
        throw error;
      }
    }
    void open().catch(() => { if (!disposed) failed(); });
    return () => {
      disposed = true;
      if (suspend) suspended.current = suspend();
    };
  }, [changed, failed, ready]);
  return <div ref={container} className="book-engine" aria-label="整表编辑器" />;
}
