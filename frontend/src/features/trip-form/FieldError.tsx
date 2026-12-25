import { Icon } from '../../components/Icon'

/** A field's error line: an icon and the message, linked to the field by `id` for screen readers. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="field-error">
      <Icon name="warning" size={14} />
      <span>{message}</span>
    </p>
  )
}
