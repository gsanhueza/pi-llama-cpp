import { getSettingsListTheme } from "@earendil-works/pi-coding-agent";
import type { SettingItem } from "@earendil-works/pi-tui";
import { SettingsList } from "@earendil-works/pi-tui";
import type { DialogFactory } from "../../dialog/factory";
import type { LlamaServer } from "../../../interfaces/settings";
import type { BaseViewOptions } from "../../views/listOptions";
import { FIELDS, FieldMessages, HINTS, TITLES, pluralize } from "../../strings";
import { ItemBuilder } from "../itemBuilder";
import { ServerFields, type ServerField } from "./fields";
import { ServerDisplay } from "./utils";
import { ModelsFilterView } from "./modelsView";

/**
 * Builds `SettingItem` objects for server rows and their field-edit submenus.
 */
export class ServerItemBuilder extends ItemBuilder<LlamaServer, ServerField> {
  constructor(
    dialogs: DialogFactory,
    /** Options for constructing the models-filter drill-down view. */
    private readonly baseOptions?: BaseViewOptions,
  ) {
    super(dialogs);
  }

  protected override get fields(): readonly ServerField[] {
    return ServerFields.all;
  }

  /**
   * Adds the field-edit submenu: an `InputDialog` validating against the
   * field definition.
   */
  protected override decorate(
    def: ServerField,
    base: SettingItem,
  ): SettingItem {
    return {
      ...base,
      submenu: this.dialogs.inputSubmenu(
        TITLES.edit(def.label),
        FieldMessages.of(def.field),
        def.placeholder,
        def.validate,
      ),
    };
  }

  /**
   * Builds the `SettingItem` for one server row in the top-level list.
   * Enter drills into the server's field-edit submenu, which ends with a
   * models-filter row opening the per-entry editor instead.
   * @returns The built `SettingItem`.
   */
  buildRow(
    server: LlamaServer,
    index: number,
    onChange: (field: string, value: string) => void,
    healthEmoji: string,
    onSubmenuChange: () => void,
  ): SettingItem {
    return {
      id: `server-${index}`,
      label: `${healthEmoji} ${server.url}`,
      description: HINTS.serverRow,
      currentValue: ServerDisplay.suffix(server),
      submenu: (_cv, done) => {
        // Rebuild the field items on open so they prefill with current values
        const items = this.buildFieldItems(server).map((item) => {
          const originalSubmenu = item.submenu;
          if (!originalSubmenu) return item;
          return {
            ...item,
            submenu: (cv: string, done: (selectedValue?: string) => void) => {
              const component = originalSubmenu(cv, (value) => {
                if (value !== undefined) onChange(item.id, value);
                done(value);
              });
              return component;
            },
          };
        });

        // The field list, captured so the models editor can refresh the
        // row summary after closing — the captured `server` is stale
        // after persists.
        let fieldList: SettingsList | undefined;

        // Models-filter row: opens the per-entry editor (add/delete one
        // at a time) instead of a single-value InputDialog. Appended after
        // the registry fields so the wizard and `editServer` stay
        // registry-driven.
        items.push({
          id: "models",
          label: FIELDS.models.label,
          description: FieldMessages.of(FIELDS.models),
          currentValue: modelsSummary(server),
          submenu: (
            _cv: string,
            modelsDone: (selectedValue?: string) => void,
          ) => {
            if (!this.baseOptions) {
              modelsDone();
              return new SettingsList(
                [],
                3,
                getSettingsListTheme(),
                () => {},
                () => {},
              );
            }
            const options = this.baseOptions;
            const view = new ModelsFilterView(options, index, () => {
              // Refresh the summary from the live snapshot — the
              // captured `server` is stale after persists.
              fieldList?.updateValue(
                "models",
                modelsSummary(options.servers[index]),
              );
              modelsDone();
            });
            view.focused = true;
            return view;
          },
        } satisfies SettingItem);

        onSubmenuChange();
        fieldList = new SettingsList(
          items,
          Math.min(items.length + 2, 15),
          getSettingsListTheme(),
          () => {},
          () => {
            onSubmenuChange();
            done();
          },
        );
        return fieldList;
      },
    };
  }
}

/** Row summary for the models-filter row: entry count or `all models`. */
function modelsSummary(server: LlamaServer): string {
  if (!server.models) return "all models";
  return pluralize(server.models.length, "entry", "entries");
}
