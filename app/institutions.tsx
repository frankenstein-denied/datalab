"use client";

import { useState } from "react";
import { sorsuSeal } from "./branding/sorsu-seal";

export default function InstitutionMarks() {
  const [hasCictLogo, setHasCictLogo] = useState(true);

  return (
    <div className="institution-marks" aria-label="Sorsogon State University · College of Information and Communications Technology">
      <span className="institution-seal-crop">
        <img src={sorsuSeal} width={36} height={36} alt="SorSU seal" />
      </span>
      {hasCictLogo
        ? <img src="/branding/cict.png" width={36} height={36} alt="CICT logo" onError={() => setHasCictLogo(false)} />
        : <span className="institution-label">CICT</span>}
    </div>
  );
}
