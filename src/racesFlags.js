import AL from './images/flags/AL.svg';
import AM from './images/flags/AM.svg';
import BA from './images/flags/BA.svg';
import BG from './images/flags/BG.svg';
import GE from './images/flags/GE.svg';
import GR from './images/flags/GR.svg';
import HR from './images/flags/HR.svg';
import HU from './images/flags/HU.svg';
import KZ from './images/flags/KZ.svg';
import ME from './images/flags/ME.svg';
import MK from './images/flags/MK.svg';
import RO from './images/flags/RO.svg';
import RS from './images/flags/RS.svg';
import SI from './images/flags/SI.svg';
import TR from './images/flags/TR.svg';
import UZ from './images/flags/UZ.svg';

const FLAGS = {AL, AM, BA, BG, GE, GR, HR, HU, KZ, ME, MK, RO, RS, SI, TR, UZ};

function flagUrl(code) {
    return FLAGS[code] || null;
}

export {flagUrl};
