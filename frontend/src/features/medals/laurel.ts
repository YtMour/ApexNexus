import { qk } from "@/lib/api";

export type Laurel = {
  tournamentId: string;
  tournamentTitle: string;
  teamName: string;
  awardedAt: string;
};

export type PlayerLaurels = {
  items: Laurel[];
  matchPoint?: Laurel[];
  matchPointHidden?: number;
};

export const laurelKey = (id: string) => [...qk.player(id), "laurels"] as const;
export const laurelDate = (date: string) => new Date(date).toLocaleDateString("zh-CN", {
  year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Shanghai",
});
