export function SwitchGlyph({ on, large = false }: { on: boolean; large?: boolean }) {
  const box = large ? 'h-[22px] w-10' : 'h-4 w-[30px]';
  return (
    <span
      aria-hidden
      className={`flex shrink-0 border-2 border-current ${box} ${on ? 'justify-end' : 'justify-start'}`}
    >
      <span className={`bg-current ${large ? 'w-4' : 'w-3'}`} />
    </span>
  );
}
