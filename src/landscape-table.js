'use strict';

// Run after citeproc: citations in table cells and captions must already have
// been rendered before the table is converted to a self-contained LaTeX block.
const filter = String.raw`
local scholar_revtex = false
local function manualCaption(block)
  return block and (block.t == 'Para' or block.t == 'Plain') and pandoc.utils.stringify(block):match('^%s*[Tt]able%s+%d+[%.:]%s+.+') ~= nil
end

local function isLandscape(block)
  return block and block.t == 'Div' and block.classes:includes('landscape-table')
end

-- Earlier versions left manually numbered captions outside the block. Bring
-- an immediately adjacent caption along at render time, without editing the note.
local function associateCaptions(blocks)
  local result, i = {}, 1
  while i <= #blocks do
    local block = blocks[i]
    if isLandscape(block) and #block.content == 1 and block.content[1].t == 'Table' and #block.content[1].caption.long == 0 and manualCaption(blocks[i+1]) then
      block.content:insert(blocks[i+1])
      i = i + 1
    elseif manualCaption(block) and isLandscape(blocks[i+1]) and #blocks[i+1].content == 1 and blocks[i+1].content[1].t == 'Table' and #blocks[i+1].content[1].caption.long == 0 and not manualCaption(blocks[i+2]) and not isLandscape(blocks[i-1]) and not (blocks[i-1] and blocks[i-1].t == 'Table') then
      blocks[i+1].content:insert(1, block)
      block = blocks[i+1]
      i = i + 1
    end
    result[#result+1] = block
    i = i + 1
  end
  return result
end

local function renderLandscape(div)
  if not div.classes:includes('landscape-table') then return nil end
  local tableBlock, before, after
  if #div.content == 1 and div.content[1].t == 'Table' then tableBlock = div.content[1]
  elseif #div.content == 2 and manualCaption(div.content[1]) and div.content[2].t == 'Table' then before, tableBlock = div.content[1], div.content[2]
  elseif #div.content == 2 and div.content[1].t == 'Table' and manualCaption(div.content[2]) then tableBlock, after = div.content[1], div.content[2]
  else
    error('A landscape-table block must contain exactly one Markdown table and its caption.')
  end
  local tex = pandoc.write(pandoc.Pandoc({tableBlock}), 'latex')
  local begin = '\\begin{longtable}'
  local ending = '\\end{longtable}'
  local b = tex:find(begin, 1, true)
  local colstart, colend = tex:find('%b{}', (b or 0) + #begin)
  local top = tex:find('\\toprule', (colend or 0) + 1, true)
  local firsthead = tex:find('\\endfirsthead', (top or 0) + 1, true) or tex:find('\\endhead', (top or 0) + 1, true)
  local lastfoot = tex:find('\\endlastfoot', (firsthead or 0) + 1, true)
  local finish = tex:find(ending, (lastfoot or 0) + 1, true)
  if not (b and colstart and colend and top and firsthead and lastfoot and finish) then
    error('Could not convert this table to a single landscape page with this version of Pandoc.')
  end
  local columns = tex:sub(colstart, colend)
  local caption = tex:sub(colend + 1, top - 1)
  caption = caption:gsub('\\tabularnewline%s*$', '')
  caption = caption:gsub('\\caption', '\\captionof{table}', 1)
  local heading = tex:sub(top, firsthead - 1)
  local rows = tex:sub(lastfoot + #'\\endlastfoot', finish - 1)
  local suffix = tex:sub(finish + #ending)
  -- Pandoc groups captionless longtables to suppress numbering. The grouping
  -- is unnecessary for tabular, so discard its matching closing brace.
  if tex:sub(1, b - 1):find('\\def\\LTcaptype{none}', 1, true) then suffix = suffix:gsub('^%s*}', '', 1) end
  local beforeText = before and pandoc.write(pandoc.Pandoc({before}), 'latex') or ''
  local afterText = after and pandoc.write(pandoc.Pandoc({after}), 'latex') or ''
  local start = '\\begin{landscape}\n\\begin{center}\n'
  local finishPage = '\\end{center}\n\\end{landscape}\n'
  local width, height = '\\linewidth', '0.9\\textheight'
  if scholar_revtex then
    -- REVTeX's output routine is incompatible with pdflscape. Its own
    -- turnpage mechanism rotates a full-page table float instead.
    start = '\\begin{turnpage}\n\\begin{table*}[p]\n\\ifXeTeX\\special{pdf:put @thispage << /Rotate 90 >>}\\fi\n\\centering\n'
    finishPage = '\\end{table*}\n\\end{turnpage}\n\\clearpage\n'
    width, height = '\\textheight', '0.9\\textwidth'
    caption = caption:gsub('\\captionof{table}', '\\caption', 1)
  end
  local result = start ..
    '\\begin{adjustbox}{max totalsize={' .. width .. '}{' .. height .. '},center}\n' ..
    '\\begin{minipage}{' .. width .. '}\n\\centering\n' .. beforeText .. caption .. '\n\\par\\smallskip\n' ..
    '\\begin{adjustbox}{max width=\\linewidth,center}\n' ..
    '\\begin{tabular}' .. columns .. '\n' .. heading .. rows ..
    '\\bottomrule\n\\end{tabular}\n\\end{adjustbox}\n\\par\\smallskip\n' .. suffix .. afterText ..
    '\n\\end{minipage}\n\\end{adjustbox}\n' .. finishPage
  return pandoc.RawBlock('latex', result)
end
return {{Blocks = associateCaptions}, {Div = renderLandscape}}
`;

const preamble = String.raw`\usepackage{pdflscape}
\usepackage{adjustbox}
\usepackage{booktabs}
\usepackage{array}
\usepackage{calc}
\makeatletter
\@ifundefined{captionof}{\usepackage{capt-of}}{}
\providecommand\pandocfootnotemark[1]{\footnotemark{}%
  \expandafter\xdef\csname pandoc@fn@#1\endcsname{%
    \noexpand\pandoc@fnrestore{\unexpanded\expandafter{\@thefnmark}}%
    {\ifdefined\Hy@footnote@currentHref\unexpanded\expandafter{\Hy@footnote@currentHref}\fi}}}
\providecommand\pandoc@fnrestore[2]{\gdef\@thefnmark{#1}%
  \ifdefined\Hy@footnote@currentHref\gdef\Hy@footnote@currentHref{#2}\fi}
\providecommand\pandocfootnotetext[1]{\csname pandoc@fn@#1\endcsname\@footnotetext}
\makeatother
`;
module.exports = {filter, preamble};
