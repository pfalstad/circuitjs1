#!/usr/bin/perl
# Generates e-*.html from book.html, and e-index.html from toc-template.html.
# The generated pages use book.css, so deploy that along with them.
#
# book.html directives:
#   %group Title / %endgroup    chapter (or section, if nested)
#   %entry id Title             page with circuit id.txt; text follows
#   %filter id Title            same, but using the analog filter applet
#   %appsize w h                simulator size for the next page only
#   %end                        ignore everything after this
#   # ...                       comment
use strict;
use warnings;
use POSIX qw(strftime);

my $prefix = "e-";
my $date = strftime "%a %b %e %Y", localtime;
my ($appw_default, $apph_default) = (640, 450);

# ---- read book.html

my @chapters;	# top-level groups: { title, slug, items }
my @stack;	# currently open groups
my @pages;	# all pages, in order
my $page;
my ($appw, $apph) = ($appw_default, $apph_default);

open(my $in, "<:encoding(iso-8859-1)", "book.html") || die "opening book.html: $!";
while (my $line = <$in>) {
    next if $line =~ /^#/;
    last if $line =~ /^%end$/;
    if ($line =~ /^%group (.*)/) {
	my $group = { title => $1, items => [] };
	if (@stack) {
	    push @{$stack[-1]{items}}, $group;
	} else {
	    ($group->{slug} = lc "ch-$1") =~ s/[^a-z0-9]+/-/g;
	    $group->{slug} =~ s/-$//;
	    push @chapters, $group;
	}
	push @stack, $group;
    } elsif ($line =~ /^%endgroup$/) {
	die "book.html:$.: %endgroup without %group\n" if !@stack;
	pop @stack;
    } elsif ($line =~ /^%appsize ([0-9]+) ([0-9]+)/) {
	$appw = $1 < $appw_default ? $appw_default : $1;
	$apph = $2;
    } elsif ($line =~ /^%(entry|filter) ([^ ]*) (.*)/) {
	die "book.html:$.: $2 is not in a group\n" if !@stack;
	$page = { id => $2, title => $3, file => "$prefix$2.html", body => "",
		  isfilter => $1 eq "filter", chapter => $stack[0],
		  groups => [ @stack ], w => $appw, h => $apph + 50 };
	($page->{w}, $page->{h}) = (800, 550) if $page->{isfilter};
	push @{$stack[-1]{items}}, $page;
	push @pages, $page;
	($appw, $apph) = ($appw_default, $apph_default);
    } elsif ($page) {
	$page->{body} .= $line;
    }
}
close($in);

# ---- write the pages

for my $i (0 .. $#pages) {
    my $p = $pages[$i];
    print "Need to finish $p->{file}!\n" if $p->{body} !~ /\S/;
    writeFile($p->{file}, pageHtml($p, $i > 0 ? $pages[$i-1] : undef, $pages[$i+1]));
}

# ---- write the index

open(my $tmpl, "<:encoding(UTF-8)", "toc-template.html") || die "opening toc-template.html: $!";
my $index = join "", <$tmpl>;
close($tmpl);
my $toc = join "", map {
    "<section id=\"$_->{slug}\">\n<h2>" . esc($_->{title}) . "</h2>\n" .
    listHtml($_) . "</section>\n"
} @chapters;
$index =~ s/<<>>\n?/$toc/ || die "no <<>> in toc-template.html\n";
$index =~ s/<<date>>/$date/g;
$index =~ s/<<count>>/scalar @pages/ge;
writeFile("${prefix}index.html", $index);

# ---- subroutines

sub esc {
    my $s = shift;
    $s =~ s/&(?!#?\w+;)/&amp;/g;	# leave entities alone
    $s =~ s/</&lt;/g;
    $s =~ s/"/&quot;/g;
    return $s;
}

sub writeFile {
    my ($file, $html) = @_;
    # plain ascii output, so it doesn't matter what charset the server claims
    $html =~ s/([^\x00-\x7f])/"&#" . ord($1) . ";"/ge;
    open(my $out, ">", $file) || die "opening $file: $!";
    print $out $html;
    close($out) || die "writing $file: $!";
}

# nested list of the pages in a group.  If $current is given, we're making the
# sidebar for that page; otherwise we're making the index, which has ids so that
# pages can link back to their own line.
sub listHtml {
    my ($group, $current) = @_;
    my $html = "<ul>\n";
    for my $item (@{$group->{items}}) {
	if ($item->{items}) {
	    $html .= "<li class=\"sub\"><b>" . esc($item->{title}) . "</b>\n" .
		listHtml($item, $current) . "</li>\n";
	    next;
	}
	my $id = $current ? "" : " id=\"$item->{id}\"";
	my $here = $current && $item == $current ? " aria-current=\"page\"" : "";
	$html .= "<li$id><a href=\"$item->{file}\"$here>" . esc($item->{title}) . "</a></li>\n";
    }
    return $html . "</ul>\n";
}

sub sidebarHtml {
    my $p = shift;
    my $html = "<ul class=\"chapters\">\n";
    for my $ch (@chapters) {
	my $open = $ch == $p->{chapter};
	# other chapters link to their first page
	my ($first) = grep { $_->{chapter} == $ch } @pages;
	next if !$first;
	my $href = $open ? "${prefix}index.html#$ch->{slug}" : $first->{file};
	$html .= "<li" . ($open ? " class=\"open\"" : "") .
	    "><a href=\"$href\">" . esc($ch->{title}) . "</a>\n" .
	    ($open ? listHtml($ch, $p) : "") . "</li>\n";
    }
    return $html . "</ul>\n";
}

sub pagerLink {
    my ($p, $rel, $label) = @_;
    return "<span></span>\n" if !$p;
    return "<a class=\"$rel\" rel=\"$rel\" href=\"$p->{file}\"><small>$label</small> " .
	esc($p->{title}) . "</a>\n";
}

sub pageHtml {
    my ($p, $prev, $next) = @_;
    my $title = esc($p->{title});
    my $crumbs = join " <i>/</i> ",
	"<a href=\"${prefix}index.html#$p->{chapter}{slug}\">" . esc($p->{chapter}{title}) . "</a>",
	map { esc($_->{title}) } @{$p->{groups}}[1 .. $#{$p->{groups}}];
    my $sidebar = sidebarHtml($p);
    my $pager = pagerLink($prev, "prev", "Previous") . pagerLink($next, "next", "Next");

    # the filter applet has the same circuits, without the -af suffix
    my $circuit = $p->{id};
    $circuit =~ s/-af$// if $p->{isfilter};
    my $sim = ($p->{isfilter} ? "../afilter/" : "") . "circuitjs.html?startCircuit=$circuit.txt";
    my $filterlink = $p->{isfilter} ? "<a href=\"/afilter/\">Analog Filter Applet</a>\n" : "";

    return <<EOF;
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>$title</title>
<link rel="icon" href="favicon.ico">
<link rel="stylesheet" href="book.css">
</head>
<body>
<header class="top">
<a class="home" href="index.html">Circuit Simulator</a>
<a href="${prefix}index.html#$p->{id}">All examples</a>
</header>
<div class="layout">
<main>
<div class="screen">
<p class="crumbs">$crumbs</p>
<div class="heading">
<h1>$title</h1>
<p class="simlinks"><a href="$sim">Open in full simulator</a>
$filterlink</p>
</div>
<iframe class="sim" title="$title circuit simulation" style="--w:$p->{w};--h:$p->{h}" src="$sim&amp;hideMenu=true"></iframe>
<div class="text">
$p->{body}</div>
<nav class="pager" aria-label="Previous and next">
$pager</nav>
</div>
</main>
<nav class="side" aria-label="Examples">
$sidebar</nav>
</div>
<footer>
<a href="http://www.falstad.com/mathphysics.html">Math and Physics Applets</a>
<a href="http://www.falstad.com/index.html">falstad.com</a>
<span><i>java@</i><i>falstad.com</i></span>
<span>Generated $date</span>
</footer>
</body>
</html>
EOF
}
