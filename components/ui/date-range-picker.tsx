"use client";

import { useEffect, useMemo, useState } from "react";
import { DayPicker, type DateRange } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
import "react-day-picker/style.css";
import * as Popover from "@radix-ui/react-popover";
import {
  addDays,
  differenceInCalendarDays,
  format,
  startOfMonth,
} from "date-fns";
import { CalendarIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  from?: string;
  to?: string;
  maxSpanDays?: number;
  className?: string;
  onChange: (from: string, to: string) => void;
};

function parseDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function toValue(date?: Date): string {
  return date ? format(date, "yyyy-MM-dd") : "";
}

function display(value?: string): string {
  return value ? value.replaceAll("-", "/") : "";
}

export function DateRangePicker({
  from,
  to,
  maxSpanDays = 366,
  className,
  onChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const selectedFrom = useMemo(() => parseDate(from), [from]);
  const selectedTo = useMemo(() => parseDate(to), [to]);
  const [month, setMonth] = useState<Date>(
    selectedFrom ?? selectedTo ?? new Date(),
  );

  useEffect(() => {
    if (selectedFrom) setMonth(startOfMonth(selectedFrom));
  }, [selectedFrom]);

  const selected: DateRange | undefined = selectedFrom
    ? { from: selectedFrom, to: selectedTo }
    : undefined;

  const disabled = useMemo(() => {
    if (selectedFrom && !selectedTo) {
      return { after: addDays(selectedFrom, maxSpanDays) };
    }
    return undefined;
  }, [selectedFrom, selectedTo, maxSpanDays]);

  function handleSelect(next: DateRange | undefined) {
    if (!next?.from) {
      onChange("", "");
      return;
    }
    let start = next.from;
    let end = next.to;
    if (end && end < start) {
      [start, end] = [end, start];
    }
    if (end && differenceInCalendarDays(end, start) > maxSpanDays) {
      end = addDays(start, maxSpanDays);
    }
    onChange(toValue(start), toValue(end));
    if (end) setOpen(false);
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          className={cn(
            "h-9 min-w-[230px] justify-start gap-2 font-normal",
            !from && "text-muted-foreground",
            className,
          )}
        >
          <CalendarIcon className="h-4 w-4" />
          {from
            ? `${display(from)} - ${to ? display(to) : "选择结束日期"}`
            : "选择日期范围"}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-50 w-auto max-w-[calc(100vw-2rem)] overflow-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl"
          style={
            {
              "--rdp-accent-color": "#18181b",
              "--rdp-accent-background-color": "#f4f4f5",
              "--rdp-day-height": "36px",
              "--rdp-day-width": "36px",
              "--rdp-day_button-height": "34px",
              "--rdp-day_button-width": "34px",
              "--rdp-range_middle-background-color": "#f4f4f5",
              "--rdp-range_middle-color": "#18181b",
              "--rdp-today-color": "#18181b",
            } as React.CSSProperties
          }
        >
          <DayPicker
            mode="range"
            selected={selected}
            onSelect={handleSelect}
            month={month}
            onMonthChange={setMonth}
            numberOfMonths={2}
            locale={zhCN}
            captionLayout="dropdown"
            startMonth={new Date(2000, 0)}
            endMonth={new Date()}
            disabled={disabled}
            showOutsideDays
          />

        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
