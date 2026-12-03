"use client";

import { useEffect, useState } from "react";
import {
  getJobTypeOptions,
  SEED_JOB_TYPES,
  type JobTypeOption,
} from "@/data/jewels-job-types";

const EVENT = "sprks:jewels-job-types";

export function useJobTypeOptions(): JobTypeOption[] {
  const [list, setList] = useState<JobTypeOption[]>(SEED_JOB_TYPES);
  useEffect(() => {
    const sync = () => setList(getJobTypeOptions());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}
