import { ArrowRight, CalendarDays } from "lucide-react";
import { Link } from "react-router-dom";
import { cupPath, cupTitle, teamLimit } from "./event";
import hero from "./assets/cover-portrait.webp";
import logo from "./assets/brand-cup.webp";
import "./ticket.css";

export function CupTicket() {
  return (
    <Link className="cup-ticket" to={cupPath}>
      <div className="cup-ticket-art">
        <img src={hero} alt="" />
        <img className="cup-ticket-logo" src={logo} alt={cupTitle} />
      </div>
      <div className="cup-ticket-info">
        <div className="cup-ticket-host">
          世界尽头电竞俱乐部 <span>×</span> Evo
        </div>
        <div className="cup-ticket-meta">
          <div className="cup-ticket-scale">
            <strong>{teamLimit}</strong> 支战队
          </div>
          <div className="cup-ticket-date">
            <CalendarDays size={15} aria-hidden />
            报名时间待公布
          </div>
        </div>
      </div>
      <div className="cup-ticket-stub">
        <span>
          进入赛事
          <ArrowRight size={20} strokeWidth={2.6} aria-hidden />
        </span>
      </div>
    </Link>
  );
}
