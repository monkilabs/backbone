interface HelloWorldProps {
  name?: string;
}

export function HelloWorld({ name = 'World' }: HelloWorldProps) {
  return <h2>Hello, {name}!</h2>;
}
