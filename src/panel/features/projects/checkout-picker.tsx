import { Combobox } from "@base-ui/react/combobox";
import { useRef, type ReactNode } from "react";

import { Chevron } from "../../shared/components/chevron.tsx";
import { matchesSearch } from "../../shared/components/select/lookup-matching.ts";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";

interface Entry {
  repository: string;
  name: string;
  status?: string;
}

export interface CheckoutNavigation {
  choose: (path: string) => void;
  onClose: () => void;
  restoreFocus: () => HTMLElement | null;
}

interface CheckoutPickerProps extends CheckoutNavigation {
  title: string;
  items?: Entry[];
  empty: string;
  failure?: ReactNode;
}

export function CheckoutPicker({
  title,
  items,
  choose,
  onClose,
  restoreFocus,
  empty,
  failure,
}: CheckoutPickerProps) {
  const search = useRef<HTMLInputElement>(null);

  function select(item: Entry | null) {
    if (item) choose(item.repository);
  }

  return (
    <DecisionDialog
      kind="checkout-list"
      title={title}
      busy={false}
      onClose={onClose}
      initialFocus={search}
      finalFocus={restoreFocus}
    >
      <Combobox.Root<Entry>
        inline
        open
        autoHighlight
        items={items ?? []}
        itemToStringLabel={(item) => item.name}
        itemToStringValue={(item) => item.repository}
        filter={(item, query) =>
          matchesSearch(query, [item.name, item.repository, item.status])
        }
        onValueChange={select}
      >
        <Combobox.Input
          ref={search}
          className="lookup-search"
          aria-label="Search by name or path"
          placeholder="Search by name or path"
        />
        <div className="decision-body scroll-fade">
          {failure}
          {!items && !failure && (
            <p className="form-note empty-state" role="status">
              Loading checkouts…
            </p>
          )}
          {items && (
            <Combobox.Empty className="select-empty">
              {items.length ? "No matching checkouts." : empty}
            </Combobox.Empty>
          )}
          <Combobox.List>
            {(item: Entry) => (
              <Combobox.Item
                className="select-item"
                key={item.repository}
                value={item}
              >
                <span className="select-item-text">
                  <span>{item.name}</span>
                  <code className="select-item-description">
                    {item.repository}
                  </code>
                  {item.status && (
                    <span className="select-item-description">
                      {item.status}
                    </span>
                  )}
                </span>
                <Chevron />
              </Combobox.Item>
            )}
          </Combobox.List>
        </div>
      </Combobox.Root>
    </DecisionDialog>
  );
}
