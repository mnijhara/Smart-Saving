// Accessible wiring for a field-level error message.
//
// The wallet's rejection feedback ("That card is already in your
// wallet.") rendered as a bare role="status" paragraph: announced
// once, but never programmatically tied to the card-name input, so a
// screen-reader user tabbing back to the field heard no error and the
// field never reported itself invalid (WCAG 2.2 3.3.1 Error
// Identification, 1.3.1/4.1.2). Accessible-error guidance: identify
// the field in text next to it, connect the message with
// aria-describedby, and set aria-invalid only while the value is
// actually invalid -- never on load, and not for unrelated status
// messages (backup import/export results are not errors in this
// input, so they stay plain status announcements).

export interface InputErrorAria {
  /** true only while feedback reports an error in this input. */
  'aria-invalid': true | undefined;
  /** Feedback element id while feedback is shown, else undefined. */
  'aria-describedby': string | undefined;
}

export function inputErrorAria(
  hasFeedback: boolean,
  inputError: boolean,
  feedbackId: string,
): InputErrorAria {
  return {
    'aria-invalid': hasFeedback && inputError ? true : undefined,
    'aria-describedby': hasFeedback ? feedbackId : undefined,
  };
}
