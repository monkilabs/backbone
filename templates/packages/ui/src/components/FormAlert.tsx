interface FormAlertProps {
  type: 'error' | 'success';
  message: string;
}

export function FormAlert({ type, message }: FormAlertProps) {
  return (
    <div role="alert" data-type={type}>
      {message}
    </div>
  );
}
