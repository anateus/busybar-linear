#!/usr/bin/perl
#
# One-shot HTTP/1.1 handler for macOS launchd socket activation (inetdCompatibility).
# launchd accepts a TCP connection and invokes this script with STDIN/STDOUT wired
# directly to the client socket; this script handles one request, runs /usr/bin/open
# for validated linear://<workspace>/issue/<id> URLs, replies, and exits immediately.
#
# Uses macOS's built-in /usr/bin/perl + core JSON::PP (no Homebrew, Node, or Xcode CLT).

use strict;
use warnings;
use JSON::PP qw(decode_json encode_json);
use POSIX qw(_exit);

my $MAX_LINE_BYTES   = 2048;
my $MAX_HEADERS      = 64;
my $MAX_HEADER_BYTES = 8192;
my $MAX_BODY_BYTES   = 4096;
my $TIMEOUT_SECONDS  = 5;

local $SIG{ALRM} = sub { _exit(0); };
alarm($TIMEOUT_SECONDS);

binmode STDIN;
binmode STDOUT;
$| = 1;

my $buf = '';

sub read_line {
    my ($max_len) = @_;
    while (1) {
        my $idx = index($buf, "\n");
        if ($idx >= 0) {
            return undef if $idx > $max_len;
            my $line = substr($buf, 0, $idx + 1, '');
            $line =~ s/\r?\n\z//;
            return $line;
        }
        return undef if length($buf) > $max_len;
        my $chunk = '';
        my $n = sysread(STDIN, $chunk, 4096);
        return undef if !defined($n) || $n == 0;
        $buf .= $chunk;
    }
}

sub read_exact {
    my ($need) = @_;
    return '' if $need == 0;
    while (length($buf) < $need) {
        my $chunk = '';
        my $n = sysread(STDIN, $chunk, $need - length($buf));
        return undef if !defined($n) || $n == 0;
        $buf .= $chunk;
    }
    return substr($buf, 0, $need, '');
}

sub write_all {
    my ($data) = @_;
    my $off = 0;
    my $len = length($data);
    while ($off < $len) {
        my $n = syswrite(STDOUT, $data, $len - $off, $off);
        last if !defined($n) || $n == 0;
        $off += $n;
    }
}

sub respond {
    my ($code, $reason, $payload) = @_;
    my $body = encode_json($payload) . "\n";
    my $resp = join(
        "\r\n",
        "HTTP/1.1 $code $reason",
        "Content-Type: application/json",
        "Content-Length: " . length($body),
        "Connection: close",
        "",
        ""
    ) . $body;
    write_all($resp);
    exit(0);
}

sub ct_eq {
    my ($a, $b) = @_;
    return 0 unless defined($a) && defined($b);
    return 0 if length($a) != length($b);
    my $diff = 0;
    for (my $i = 0; $i < length($a); $i++) {
        $diff |= ord(substr($a, $i, 1)) ^ ord(substr($b, $i, 1));
    }
    return $diff == 0;
}

sub expected_token {
    if (defined $ENV{LINEAR_OPENER_TOKEN} && $ENV{LINEAR_OPENER_TOKEN} ne '') {
        return $ENV{LINEAR_OPENER_TOKEN};
    }
    my $path = $ENV{LINEAR_OPENER_TOKEN_FILE};
    if (defined $path && $path ne '' && open(my $fh, '<', $path)) {
        my $tok = <$fh>;
        close($fh);
        if (defined $tok) {
            $tok =~ s/\A\s+|\s+\z//g;
            return $tok if $tok ne '';
        }
    }
    return undef;
}

sub valid_linear_url {
    my ($url) = @_;
    return 0 unless defined($url) && !ref($url);
    return 0 unless $url =~ m{\Alinear://([A-Za-z0-9][A-Za-z0-9._-]*)/issue/([A-Za-z0-9][A-Za-z0-9_-]*)\z};
    my ($workspace, $issue_id) = ($1, $2);
    return 0 if index($workspace, '..') >= 0;
    return 0 if length($workspace) > 100 || length($issue_id) > 64;
    return 1;
}

sub launch_url {
    my ($cmd, $url) = @_;
    my $pid = fork();
    return -1 unless defined $pid;
    if ($pid == 0) {
        # Detach from the accepted TCP socket before exec so /usr/bin/open never holds it open.
        open(STDIN,  '<', '/dev/null');
        open(STDOUT, '>', '/dev/null');
        open(STDERR, '>', '/dev/null');
        { no warnings 'exec'; exec { $cmd } $cmd, $url; }
        _exit(127);
    }
    waitpid($pid, 0);
    return ($? == -1) ? -1 : ($? >> 8);
}

# 1. Request line
my $req_line = read_line($MAX_LINE_BYTES);
respond(400, "Bad Request", { ok => JSON::PP::false, error => "Malformed request" })
    unless defined $req_line;

if ($req_line !~ m{\A([A-Z]+)\s+(\S+)\s+HTTP/1\.[01]\z}) {
    respond(400, "Bad Request", { ok => JSON::PP::false, error => "Invalid request line" });
}
my ($method, $target) = ($1, $2);
(my $path = $target) =~ s/\?.*\z//;

# 2. Headers
my %headers;
my $header_count = 0;
my $header_bytes = 0;
while (1) {
    my $line = read_line($MAX_LINE_BYTES);
    respond(400, "Bad Request", { ok => JSON::PP::false, error => "Malformed headers" })
        unless defined $line;
    last if $line eq '';
    $header_count++;
    $header_bytes += length($line);
    if ($header_count > $MAX_HEADERS || $header_bytes > $MAX_HEADER_BYTES) {
        respond(431, "Request Header Fields Too Large", { ok => JSON::PP::false, error => "Headers too large" });
    }
    if ($line =~ m{\A([A-Za-z0-9-]+)\s*:\s*(.*)\z}) {
        my ($k, $v) = (lc($1), $2);
        $v =~ s/\s+\z//;
        $headers{$k} = $v;
    } else {
        respond(400, "Bad Request", { ok => JSON::PP::false, error => "Bad header" });
    }
}

# 3. Health check (side-effect free)
if ($path eq '/health') {
    respond(405, "Method Not Allowed", { ok => JSON::PP::false, error => "Use GET" })
        unless $method eq 'GET';
    respond(200, "OK", { ok => JSON::PP::true });
}

if ($path ne '/open') {
    respond(404, "Not Found", { ok => JSON::PP::false, error => "Not found" });
}

if ($method ne 'POST') {
    respond(405, "Method Not Allowed", { ok => JSON::PP::false, error => "Use POST" });
}

# 4. Token authentication (fail closed)
my $allow_unauth = ($ENV{LINEAR_OPENER_ALLOW_UNAUTHENTICATED} || '') eq '1';
if (!$allow_unauth) {
    my $expected = expected_token();
    if (!defined $expected) {
        respond(500, "Internal Server Error", { ok => JSON::PP::false, error => "Token not configured" });
    }
    my $provided = $headers{'x-opener-token'};
    if (!ct_eq($provided, $expected)) {
        respond(401, "Unauthorized", { ok => JSON::PP::false, error => "Invalid token" });
    }
}

# 5. Body framing & payload parsing
my $cl_raw = $headers{'content-length'};
if (!defined($cl_raw) || $cl_raw !~ m{\A\d+\z}) {
    respond(411, "Length Required", { ok => JSON::PP::false, error => "Content-Length required" });
}
my $cl = int($cl_raw);
if ($cl > $MAX_BODY_BYTES) {
    respond(413, "Payload Too Large", { ok => JSON::PP::false, error => "Body too large" });
}
my $body = read_exact($cl);
respond(400, "Bad Request", { ok => JSON::PP::false, error => "Incomplete body" })
    unless defined $body;

my $url;
my $ctype = lc($headers{'content-type'} || '');
if ($ctype =~ m{\Atext/plain\b}) {
    $url = $body;
    $url =~ s/\A\s+|\s+\z//g;
} else {
    my $decoded = eval { decode_json($body) };
    if ($@ || ref($decoded) ne 'HASH') {
        respond(400, "Bad Request", { ok => JSON::PP::false, error => "Invalid JSON" });
    }
    $url = $decoded->{url};
}

if (!valid_linear_url($url)) {
    respond(400, "Bad Request", { ok => JSON::PP::false, error => "Invalid Linear URL" });
}

# 6. Open URL on macOS
my $opener_cmd = $ENV{LINEAR_OPENER_CMD} || '/usr/bin/open';
my $rc = launch_url($opener_cmd, $url);
if ($rc != 0) {
    respond(500, "Internal Server Error", { ok => JSON::PP::false, error => "open failed ($rc)" });
}

respond(200, "OK", { ok => JSON::PP::true, url => $url });
