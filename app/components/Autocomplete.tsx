"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import useDebouncedValue from "./useDebouncedValue";

interface AutocompleteProps<T> {
    label: string;
    value: T | null;
    onSelect: (item: T | null) => void;
    search: (query: string, signal: AbortSignal) => Promise<T[]>;
    getKey: (item: T) => string;
    getLabel: (item: T) => string;
    renderOption?: (item: T) => ReactNode;
    placeholder?: string;
    minChars?: number;
    debounceMs?: number;
    disabled?: boolean;
    required?: boolean;
    emptyMessage?: string;
}

export default function Autocomplete<T>({
    label,
    value,
    onSelect,
    search,
    getKey,
    getLabel,
    renderOption,
    placeholder,
    minChars = 2,
    debounceMs = 300,
    disabled,
    required,
    emptyMessage = "Sin resultados.",
}: AutocompleteProps<T>) {
    const listId = useId();
    const containerRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef(search);
    searchRef.current = search;
    const [text, setText] = useState("");
    const [options, setOptions] = useState<T[]>([]);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(false);
    const [searched, setSearched] = useState("");
    const query = useDebouncedValue(text.trim(), debounceMs);

    useEffect(() => {
        if (value || query.length < minChars) {
            setOptions([]);
            setLoading(false);
            setSearched("");
            return;
        }
        const controller = new AbortController();
        setLoading(true);
        setError(false);
        searchRef.current(query, controller.signal)
            .then((items) => {
                setOptions(items);
                setSearched(query);
            })
            .catch((searchError: unknown) => {
                if (controller.signal.aborted) return;
                void searchError;
                setOptions([]);
                setError(true);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [query, value, minChars]);

    useEffect(() => {
        const close = (event: MouseEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener("mousedown", close);
        return () => document.removeEventListener("mousedown", close);
    }, []);

    const choose = (item: T) => {
        onSelect(item);
        setText("");
        setOpen(false);
    };

    const showList = open && !value && text.trim().length >= minChars;
    const isPending = text.trim() !== query || loading;

    return (
        <div className="control-panel-field control-panel-autocomplete" ref={containerRef}>
            <span>{label}{required ? " *" : ""}</span>
            {value ? (
                <div className="control-panel-autocomplete-selected">
                    <strong>{getLabel(value)}</strong>
                    <button
                        className="control-panel-secondary-button"
                        type="button"
                        disabled={disabled}
                        onClick={() => onSelect(null)}
                    >
                        Cambiar
                    </button>
                </div>
            ) : (
                <input
                    role="combobox"
                    aria-expanded={showList}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-label={label}
                    autoComplete="off"
                    disabled={disabled}
                    placeholder={placeholder}
                    value={text}
                    onChange={(event) => {
                        setText(event.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={(event) => {
                        if (event.key === "Escape" && open) {
                            event.stopPropagation();
                            setOpen(false);
                        }
                    }}
                />
            )}
            {showList && (
                <ul className="control-panel-autocomplete-list" id={listId} role="listbox">
                    {isPending && <li className="control-panel-autocomplete-status" role="status">Buscando...</li>}
                    {!isPending && error && <li className="control-panel-autocomplete-status" role="alert">No se pudo buscar.</li>}
                    {!isPending && !error && searched === query && options.length === 0 && (
                        <li className="control-panel-autocomplete-status">{emptyMessage}</li>
                    )}
                    {!isPending && options.map((item) => (
                        <li key={getKey(item)} role="option" aria-selected="false">
                            <button type="button" onClick={() => choose(item)}>
                                {renderOption ? renderOption(item) : getLabel(item)}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
