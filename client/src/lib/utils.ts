import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTime(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatFullTime(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
}

export function fileUrl(url: string | undefined, apiOrigin: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  if (url.startsWith('sticker:')) return url;
  return `${apiOrigin}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Current interface scale (1 = 100%). The whole UI is zoomed through the html element. */
export function uiScale(): number {
  if (typeof document === 'undefined') return 1;
  const el = document.documentElement;
  const raw = el.style.getPropertyValue('--ui-zoom') || getComputedStyle(el).getPropertyValue('--ui-zoom');
  const z = Number.parseFloat(raw);
  return Number.isFinite(z) && z > 0 ? z : 1;
}

/** Viewport size in app layout pixels (screen pixels divided by the interface scale). */
export function appViewport(): { width: number; height: number } {
  const z = uiScale();
  return {
    width: (typeof window !== 'undefined' ? window.innerWidth : 1280) / z,
    height: (typeof window !== 'undefined' ? window.innerHeight : 800) / z,
  };
}

/** True when keyboard input should go to a text field instead of app shortcuts. */
export function isTypingTarget(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
    || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}
