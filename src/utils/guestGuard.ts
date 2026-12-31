import type React from 'react';

/**
 * Shared Guest Mode preview protection helpers (U4).
 * Ensures guest visitors can freely inspect visuals/layouts while blocking
 * copy, cut, drag-export, right-click save, or silent bypass across all studios.
 */
export function guardGuestAction(
  isGuest: boolean,
  onRequireLogin?: (actionLabel: string) => boolean,
  actionLabel = 'complete this action'
): boolean {
  if (!isGuest) return true;
  if (onRequireLogin) {
    return Boolean(onRequireLogin(actionLabel));
  }
  return false;
}

export function getGuestProtectedTextProps(
  isGuest: boolean,
  onRequireLogin?: (actionLabel: string) => boolean,
  actionLabel = 'copy preview results'
): {
  onCopy?: (e: React.ClipboardEvent) => void;
  onCut?: (e: React.ClipboardEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  guestSelectClassName: string;
} {
  if (!isGuest) {
    return { guestSelectClassName: '' };
  }
  const blockEvent = (e: React.SyntheticEvent) => {
    e.preventDefault();
    onRequireLogin?.(actionLabel);
  };
  return {
    onCopy: blockEvent,
    onCut: blockEvent,
    onContextMenu: blockEvent,
    guestSelectClassName: 'select-none',
  };
}

export function getGuestProtectedImageProps(
  isGuest: boolean,
  onRequireLogin?: (actionLabel: string) => boolean,
  actionLabel = 'save or copy preview images'
): {
  draggable: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
} {
  if (!isGuest) {
    return { draggable: true };
  }
  return {
    draggable: false,
    onDragStart: (e: React.DragEvent) => {
      e.preventDefault();
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      onRequireLogin?.(actionLabel);
    },
  };
}
