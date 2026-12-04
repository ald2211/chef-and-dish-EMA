import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleHelp, ClipboardCheck, PackageOpen, UserRoundCheck, UserRoundPlus } from 'lucide-react';
import type { DashboardInsights } from '../../shared/api.js';
import { Button } from '../../shared/components/ui.js';
import type { DashboardEventTab } from './events.js';
import './dashboard-insights.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const number = new Intl.NumberFormat('en-IN');
const dayLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short' });
const shortDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const eventTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const eventDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const attentionGroups = [
  { key: 'unassigned', label: 'Events without a driver', Icon: UserRoundPlus, tab: 'drivers' },
  { key: 'awaitingReturns', label: 'Events with outstanding returns', Icon: PackageOpen, tab: 'reconciliation' },
  { key: 'readyToReconcile', label: 'Events ready for reconciliation', Icon: ClipboardCheck, tab: 'reconciliation' }
] as const;

type EventGroup = DashboardInsights['attention']['unassigned'];
type OpenEvent = (id: string, tab: DashboardEventTab) => void;

export function DashboardChartHeading({ title, subtitle, explanation, controls, heading: Heading = 'h2' }: {
  title: string; subtitle?: string; explanation: string; controls?: ReactNode; heading?: 'h2' | 'h4';
}) {
  const [expanded, setExpanded] = useState(false);
  const helpId = useId();
  return <header className={controls ? 'dashboard-chart-heading dashboard-chart-heading-with-controls' : 'dashboard-chart-heading'}>
    <div className="dashboard-chart-title">
      <Heading>{title}</Heading>
      {subtitle && <p>{subtitle}</p>}
    </div>
    <Button variant="ghost" size="icon" className="dashboard-chart-help" aria-label={`About ${title.toLowerCase()}`}
      aria-expanded={expanded} aria-controls={helpId} onClick={() => setExpanded((current) => !current)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !expanded) return;
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
      }}>
      <CircleHelp size={18} aria-hidden="true" />
    </Button>
    <div className="dashboard-chart-explanation" id={helpId} hidden={!expanded}>{explanation}</div>
    {controls && <div className="dashboard-chart-controls">{controls}</div>}
  </header>;
}

export function DashboardInsightsPanel({ insights, onOpenEvent, onViewEvents, onViewUsers }: {
  insights: DashboardInsights;
  onOpenEvent: OpenEvent;
  onViewEvents: () => void;
  onViewUsers: () => void;
}) {
  const { attention, schedule, collections } = insights;
  const groups = attentionGroups.filter(({ key }) => attention[key].count > 0);
  const taskCount = groups.reduce((sum, { key }) => sum + attention[key].count, attention.awaitingVerification);
  return <div className="dashboard-insights">
    <section className="panel dashboard-insight-panel dashboard-attention" aria-label="Needs attention">
      <h2>Needs attention <span className="dashboard-count">{number.format(taskCount)}</span></h2>
      {taskCount === 0 && <p className="muted dashboard-chart-detail">No items need attention right now.</p>}
      {groups.map(({ key, label, tab, Icon }) => <AttentionDisclosure key={key}
        title={<><Icon size={17} aria-hidden="true" /><span>{label}</span><strong>{number.format(attention[key].count)}</strong></>}>
        <EventPreviewList group={attention[key]} onOpen={(id) => onOpenEvent(id, tab)} onViewEvents={onViewEvents} />
      </AttentionDisclosure>)}
      {attention.awaitingVerification > 0 && <Button variant="ghost" className="dashboard-attention-trigger" onClick={onViewUsers}>
        <UserRoundCheck size={17} aria-hidden="true" /><span>Users awaiting verification</span>
        <strong>{number.format(attention.awaitingVerification)}</strong><ChevronRight size={16} aria-hidden="true" />
      </Button>}
    </section>
    <div className="dashboard-chart-grid">
      <ScheduleChart schedule={schedule} onOpenEvent={onOpenEvent} onViewEvents={onViewEvents} />
      <PaymentsChart weeks={collections.weeks} />
    </div>
  </div>;
}

function AttentionDisclosure({ title, children }: { title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return <div className="dashboard-attention-group" data-state={open ? 'open' : 'closed'}>
    <Button variant="ghost" className="dashboard-attention-trigger" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen((current) => !current)}>
      {title}<ChevronDown className="allocation-editor-chevron" size={16} aria-hidden="true" />
    </Button>
    <div className="allocation-editor-content" id={contentId} inert={!open}>
      <div className="allocation-editor-body">{children}</div>
    </div>
  </div>;
}

function EventPreviewList({ group, onOpen, onViewEvents, showTime = false }: {
  group: EventGroup; onOpen: (id: string) => void; onViewEvents: () => void; showTime?: boolean;
}) {
  return <>
    <ul className="dashboard-event-previews">
      {group.events.map((event) => <li key={event.id}>
        <Button variant="ghost" onClick={() => onOpen(event.id)}>
          <span><strong>{event.name}</strong><small>{(showTime ? eventTime : eventDay).format(new Date(event.startsAt))} · {event.location}</small></span>
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      </li>)}
    </ul>
    {group.count > group.events.length && <Button variant="ghost" className="dashboard-view-events" onClick={onViewEvents}>View all in Events</Button>}
  </>;
}

function ScheduleChart({ schedule, onOpenEvent, onViewEvents }: {
  schedule: DashboardInsights['schedule']; onOpenEvent: OpenEvent; onViewEvents: () => void;
}) {
  const [selectedDate, setSelectedDate] = useState<string>();
  const selected = schedule.find(({ date }) => date === selectedDate) ?? schedule[0];
  const max = Math.max(1, ...schedule.map(({ count }) => count));
  return <section className="panel dashboard-insight-panel" aria-label="Event schedule">
    <DashboardChartHeading title="Event schedule" subtitle="Next 7 days · India time"
      explanation="Each bar counts the events scheduled to start that day. Select a day to see its events and start times." />
    <div className="dashboard-bar-chart dashboard-schedule-bars" role="group" aria-label="Events by day">
      {schedule.map(({ date, count }, index) => <ChartColumn key={date} label={index === 0 ? 'Today' : dayLabel.format(new Date(date))}
        name={`${shortDate.format(new Date(date))}, ${count} ${count === 1 ? 'event' : 'events'}`}
        active={date === selected?.date} onClick={() => setSelectedDate(date)}>
        <span className="dashboard-positive-bar" style={{ height: `${count / max * 100}%` }} />
      </ChartColumn>)}
    </div>
    {selected && <div className="dashboard-chart-detail" aria-live="polite">
      <strong>{shortDate.format(new Date(selected.date))} · {number.format(selected.count)} {selected.count === 1 ? 'event' : 'events'}</strong>
      {selected.count ? <EventPreviewList group={selected} onOpen={(id) => onOpenEvent(id, 'overview')} onViewEvents={onViewEvents} showTime />
        : <p className="muted">No events scheduled for this day.</p>}
    </div>}
  </section>;
}

function PaymentsChart({ weeks }: { weeks: DashboardInsights['collections']['weeks'] }) {
  const [range, setRange] = useState(4);
  const [selectedWeek, setSelectedWeek] = useState<string>();
  const visible = weeks.slice(-range);
  const selected = visible.find(({ startsOn }) => startsOn === selectedWeek) ?? visible.at(-1);
  const max = Math.max(1, ...visible.flatMap(({ paidMinor, waivedMinor }) => [paidMinor, waivedMinor]));
  return <section className="panel dashboard-insight-panel" aria-label="Payments received">
    <DashboardChartHeading title="Payments received" subtitle="By week recorded · Includes this week"
      explanation="Solid bars show payments recorded that week. Striped bars show amounts waived separately. Select a week to see both amounts."
      controls={<div className="dashboard-chart-range" role="group" aria-label="Payment chart range">
        {[4, 12].map((value) => <Button key={value} variant="ghost" aria-pressed={range === value}
          aria-label={`${value} weeks`} onClick={() => { setRange(value); setSelectedWeek(undefined); }}>{value} wk</Button>)}
      </div>} />
    <div className="dashboard-bar-chart" style={{ gridTemplateColumns: `repeat(${range}, minmax(0, 1fr))` }} role="group" aria-label="Weekly payments and waivers">
      {visible.map(({ startsOn, paidMinor, waivedMinor }, index) => <ChartColumn key={startsOn}
        label={range === 4 || index % 4 === 0 || index === visible.length - 1 ? shortDate.format(new Date(startsOn)) : ''}
        name={`Week of ${shortDate.format(new Date(startsOn))}, ${money.format(paidMinor / 100)} received, ${money.format(waivedMinor / 100)} waived`}
        active={startsOn === selected?.startsOn} onClick={() => setSelectedWeek(startsOn)}>
        <span className="dashboard-positive-bar" style={{ height: `${paidMinor / max * 100}%` }} />
        <span className="dashboard-secondary-bar" style={{ height: `${waivedMinor / max * 100}%` }} />
      </ChartColumn>)}
    </div>
    {selected && <div className="dashboard-chart-detail" aria-live="polite">
      <strong>Week of {shortDate.format(new Date(selected.startsOn))}</strong>
      <dl className="dashboard-chart-values">
        <div><dt><span className="dashboard-positive-bar" />Received</dt><dd>{money.format(selected.paidMinor / 100)}</dd></div>
        <div><dt><span className="dashboard-secondary-bar" />Waived</dt><dd>{money.format(selected.waivedMinor / 100)}</dd></div>
      </dl>
    </div>}
  </section>;
}

function ChartColumn({ label, name, active, onClick, children }: {
  label: string; name: string; active: boolean; onClick: () => void; children: ReactNode;
}) {
  return <Button variant="ghost" className="dashboard-chart-column" aria-label={name} aria-pressed={active} onClick={onClick}>
    <span className="dashboard-chart-rail" aria-hidden="true">{children}</span>
    <span className="dashboard-chart-label" aria-hidden="true">{label}</span>
  </Button>;
}
