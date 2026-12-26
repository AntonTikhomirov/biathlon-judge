export type RaceType = 'ski' | 'laps' | 'time';
export type StartMode = 'individual' | 'mass';
export type Role = 'start' | 'finish' | 'shooting' | 'penalty' | 'chief';
export type Status = 'DNS' | 'DNF' | 'DSQ' | 'OK';

export interface Athlete {
  bib: number;
  name: string;
  year?: string;
  team?: string;
  group: string;
  /** зачёт внутри забега (Юноши / Девушки, М / Ж …): места считаются отдельно по каждому */
  cls?: string;
  /** плановое время старта: мс от полуночи, либо смещение от первого старта (relativeStart) */
  startMs?: number;
  /** вне конкурса: показывается с временем, но без места */
  ooc?: boolean;
  /** как озвучивать на старте («+» перед ударной гласной), если синтезатор читает неправильно */
  say?: string;
}

export interface Race {
  id: string; // код гонки, 6 символов
  name: string;
  place: string;
  date: string; // YYYY-MM-DD
  type: RaceType;
  startMode: StartMode;
  stages: number; // число огневых рубежей
  penaltySec: number; // штраф за промах (вид 'time')
  missedLapSec: number; // штраф за непройденный штрафной круг (вид 'laps')
  rounding: 'tenth' | 'sec';
  /** время старта в протоколе — смещения (00:30, 01:00…), а не время суток */
  relativeStart?: boolean;
  athletes: Athlete[];
  updatedAt: number;
}

export type EventType = 'finish' | 'shot' | 'penalty' | 'status' | 'start' | 'void';

export interface RaceEvent {
  id: string;
  raceId: string;
  deviceId: string;
  judge: string;
  role: Role;
  type: EventType;
  bib: number | null;
  /** finish: t (мс epoch, по серверным часам); shot: stage, misses; penalty: один проезд штрафного круга (group); старые записи: stage, laps; status: status; start: t, group */
  payload: {
    t?: number;
    stage?: number;
    misses?: number;
    laps?: number;
    status?: Status;
    group?: string | null;
    reason?: string;
    /** забег подставлен автоматически (номер есть в нескольких забегах) */
    auto?: boolean;
  };
  capturedAt: number; // Date.now() устройства
  clockOffset: number; // поправка к серверу, мс
  supersedes: string | null;
  synced?: 0 | 1;
  seq?: number;
}
