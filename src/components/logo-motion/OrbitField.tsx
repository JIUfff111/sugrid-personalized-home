import type { Ref } from "react";

export function OrbitField({ glint }: { glint: Ref<HTMLDivElement> }) {
  return (
    <div className="entry-light" aria-hidden="true">
      <div className="entry-field">
        <div className="dawn-blue" />
        <div className="dawn-bloom" />
        <div className="dawn-reflection" />
        <div className="dawn-mist" />
        <div className="dawn-glint" ref={glint} />
      </div>
    </div>
  );
}
