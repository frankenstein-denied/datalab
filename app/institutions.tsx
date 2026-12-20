"use client";

import { useState } from "react";

const sorsuSeal = "https://sorsu-rsrcs-oapp.sgp1.digitaloceanspaces.com/wp-content/uploads/2023/04/sorsu.png";

export default function InstitutionMarks() {
  const [seal, setSeal] = useState<string | null>("/branding/sorsu.png");
  const [hasCictLogo, setHasCictLogo] = useState(true);

  return (
    <div className="institution-marks" aria-label="Sorsogon State University · College of Information and Communications Technology">
      {seal ? (
        <img
          src={seal}
          width={36}
          height={36}
          alt="SorSU seal"
          onError={() => setSeal(window.location.protocol === "datalab:" || seal === sorsuSeal ? null : sorsuSeal)}
          referrerPolicy="no-referrer"
        />
      ) : <span className="institution-label">SorSU</span>}
      {hasCictLogo
        ? <img src="/branding/cict.png" width={36} height={36} alt="CICT logo" onError={() => setHasCictLogo(false)} />
        : <span className="institution-label">CICT</span>}
    </div>
  );
}
