'use strict';

// Select small caps in the current roman font when that shape is defined. If
// it is missing, use TeX Gyre Termes when available; if that is missing too,
// retain uppercase instead of silently printing lowercase. This runs at the
// point of each gloss, so the selected document font and font series are known.
const glossSmallCapsPreamble = String.raw`
\makeatletter
\ifdefined\IfFontExistsTF
  \IfFontExistsTF{texgyretermes-regular.otf}{%
    \newfontfamily\scholarglossfallback{texgyretermes-regular.otf}%
  }{}
\fi
\providecommand{\scholargloss}[1]{%
  \begingroup\rmfamily
  \ifcsname\f@encoding/\f@family/\f@series/sc\endcsname
    \scshape\MakeLowercase{#1}%
  \else
    \ifdefined\scholarglossfallback
      {\scholarglossfallback\scshape\MakeLowercase{#1}}%
    \else
      #1%
    \fi
  \fi
  \endgroup
}
\makeatother
`;
module.exports = {glossSmallCapsPreamble};
